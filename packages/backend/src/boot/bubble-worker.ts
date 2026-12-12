/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import { Redis } from 'ioredis';
import { DropAndFusionGame } from 'misskey-bubble-game';
import { replayFlight } from 'misskey-bubble-game/flight.js';
import { loadConfig } from '../config.js';
import { ChallengeEngine } from '../core/bubble-challenge/engine.js';
import { GlobalEventService } from '../core/GlobalEventService.js';
import { challengeGameModes, defaultChallengeSettings } from '../core/bubble-challenge/contracts.js';
import { flightReward, flightTerms, flightTiers } from '../core/bubble-challenge/flight.js';
import type { FlightTerms } from '../core/bubble-challenge/flight.js';
import type { ChallengeInput } from '../core/bubble-challenge/engine.js';
import type { ChallengeGameMode, ChallengeSettings } from '../core/bubble-challenge/contracts.js';

type Phase = 'pending' | 'playing' | 'settling' | 'settled' | 'refunding' | 'refunded' | 'expired';
type BankPayment = { id: string; status: string; payout: number | null; rewardLimit: number; expiresAt: string };
type Stored = {
	authorization?: { id: string | null; ready: boolean; remaining: number; perPaymentLimit: number; accountName: string | null };
	authorizationUrl?: string;
	authorizationRequest?: { reference: string; amount: number; authorizationId: string | null; expiresAt?: string };
	authorizationCheckedAt?: number;
	/** 賭けて遊ぶ飛行ゲームの試合。未指定はバブルチャレンジ。 */
	flight?: FlightTerms & { score: number; proof?: { frame: number; flaps: number[] } };
	gameMode?: ChallengeGameMode;
	paymentTitle?: string;
	paymentDescription?: string;
	phase: Phase; stake: number; seed: string; policy: ChallengeSettings; apiKey: string;
	authId: string; paymentId: string | null; frame: number; inputs: ChallengeInput[];
	version: number; lastSeen: number; lastError: string | null;
	paidSeenAt?: number;
	clientDriven?: boolean;
	clockFrame?: number;
	clockAt?: number;
	settlement?: { refund: boolean; amount: number; baseAmount?: number; bonusCount?: number };
	snapshot?: ReturnType<ChallengeEngine['snapshot']>;
};
type Row = { id: string; userId: string; data: Stored };
type Live = Row & { engine: ChallengeEngine | null; busy: boolean; savedAt: number; retryAt: number; persistenceFailed?: boolean; publishing?: boolean; publishedState?: string; publishedAt?: number };

const config = loadConfig();
const secret = process.env.BUBBLE_WORKER_SECRET ?? '';
if (secret.length < 32) throw new Error('BUBBLE_WORKER_SECRET must contain at least 32 characters');
const db = new pg.Pool({ host: config.db.host, port: config.db.port, database: config.db.db, user: config.db.user, password: config.db.pass, max: 6 });
const redis = new Redis({ ...config.redisForPubsub, enableOfflineQueue: false, maxRetriesPerRequest: 1 });
redis.on('error', () => {});
const events = new GlobalEventService(config, redis);
// Exactly one physics owner may run against this database, independently of web workers.
const leader = await db.connect();
const lease = await leader.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(59678642) AS ok');
if (!lease.rows[0].ok) throw new Error('A bubble worker already owns this database');
leader.on('error', () => process.exit(1));
const sessions = new Map<string, Live>();
const userLocks = new Map<string, Promise<unknown>>();
const queuedCommands = new Map<string, number>();
const lastSync = new Map<string, number>();

/** 試合が存在しない、または本人・このゲームのものではない。一時的な失敗と区別して画面へ伝える。 */
class NotFoundError extends Error {
	constructor() { super('この試合は見つかりません。'); }
}

class BankError extends Error {
	constructor(public readonly status: number) { super('銀行との通信を再試行しています。'); }
}

async function settings() {
	const result = await db.query<{ bubbleGameSettings: Partial<ChallengeSettings>; bubbleGameApiKey: string | null }>('SELECT "bubbleGameSettings", "bubbleGameApiKey" FROM meta ORDER BY id DESC LIMIT 1');
	const row = result.rows[0];
	return { policy: { ...defaultChallengeSettings, ...row?.bubbleGameSettings }, apiKey: row?.bubbleGameApiKey ?? '' };
}

async function bank(data: Stored, path: string, body?: unknown): Promise<BankPayment> {
	const resource = data.paymentTitle ? 'payments' : 'game-payments';
	const response = await fetch(`${data.policy.bankApiUrl.replace(/\/$/, '')}/${resource}${path}`, {
		method: body === undefined ? 'GET' : 'POST',
		headers: { Authorization: `Bearer ${data.apiKey}`, 'Content-Type': 'application/json' },
		...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000),
	});
	if (!response.ok) throw new BankError(response.status);
	return await response.json() as BankPayment;
}

async function persist(live: Live) {
	if (live.engine) {
		live.data.frame = live.engine.game.frame;
		live.data.inputs = live.engine.inputs;
		live.data.snapshot = live.engine.snapshot();
	}
	const active = !['settled', 'refunded', 'expired'].includes(live.data.phase);
	await db.query('UPDATE bubble_game_session SET data=$2::jsonb, active=$3, "updatedAt"=now() WHERE id=$1', [live.id, JSON.stringify(live.data), active]);
	live.savedAt = Date.now();
}

function paymentUrl(data: Stored) {
	if (data.phase !== 'pending' || !data.paymentId) return null;
	const url = new URL(data.paymentTitle ? '/payment' : '/game-payment', data.policy.bankPageUrl);
	url.searchParams.set('id', data.paymentId);
	return url.href;
}

function serializeAuthorization(data: Stored) {
	return {
		authorizationUrl: data.phase === 'pending' ? data.authorizationUrl ?? null : null,
		authorization: data.phase === 'pending' && data.authorization ? { id: data.authorization.id, ready: data.authorization.ready, remaining: data.authorization.remaining, perPaymentLimit: data.authorization.perPaymentLimit, accountName: data.authorization.accountName } : null,
	};
}

function serializeFlight(live: Live) {
	const data = live.data;
	const flight = data.flight!;
	return {
		id: live.id, seed: data.phase === 'pending' || data.phase === 'expired' ? '' : data.seed, phase: data.phase, stake: data.stake, level: flight.level, unit: flight.unit, rewardLimit: flight.rewardLimit,
		score: flight.score, earned: data.phase === 'refunded' ? data.stake : flightReward(flight, flight.score),
		paymentUrl: paymentUrl(data), lastError: data.lastError,
		...serializeAuthorization(data),
	};
}

async function paymentAuthorization<T>(live: Live, path: string, body?: unknown): Promise<T> {
	const response = await fetch(`${live.data.policy.bankApiUrl.replace(/\/$/, '')}${path}`, {
		method: body === undefined ? 'GET' : 'POST',
		headers: { Authorization: `Bearer ${live.data.apiKey}`, 'Content-Type': 'application/json' },
		...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000),
	});
	if (!response.ok) {
		const result = await response.json().catch(() => null) as { message?: string } | null;
		if (result?.message === 'PAYMENT_AUTHORIZATION_LIMIT_EXCEEDED') throw new Error('支払い許可の残り枠が不足しています。枠を追加してください。');
		if (result?.message === 'PAYMENT_AUTHORIZATION_REQUIRED') throw new Error('銀行で支払い許可を確認してください。');
		throw new BankError(response.status);
	}
	return await response.json() as T;
}

async function refreshAuthorization(live: Live) {
	if (!live.data.paymentId || live.data.phase !== 'pending') return;
	live.data.authorization = await paymentAuthorization<NonNullable<Stored['authorization']>>(live, `/payments/${live.data.paymentId}/authorization`);
	live.data.authorizationCheckedAt = Date.now();
}

function serialize(live: Live, includeReplay = false) {
	const data = live.data;
	const snapshot = live.engine?.snapshot() ?? data.snapshot ?? { annihilations: 0, fragments: 0, earned: 0, score: 0, maxCombo: 0, frame: 0, sequence: 0, next: [], hold: null, bodies: [] };
	return {
		id: live.id, gameMode: data.gameMode ?? 'normal', gameVersion: data.version, phase: data.phase, stake: data.stake, rewardMultiplier: data.policy.rewardMultiplier,
		fragmentCap: Math.floor(data.stake * data.policy.fragmentPercent / 100), ...snapshot,
		fragmentEvery: data.policy.fragmentEvery, fragmentProgress: live.engine?.fragmentProgress ?? data.snapshot?.fragmentProgress ?? 0,
		bonusChancePercent: data.version >= 5 ? data.policy.bonusChancePercent : 0,
		bonusPairs: live.engine?.bonusPairs ?? data.snapshot?.bonusPairs ?? 0,
		bonusClears: live.engine?.bonusClears ?? data.snapshot?.bonusClears ?? 0,
		bonusUnits: live.engine?.bonusUnits ?? data.snapshot?.bonusUnits ?? 0,
		bonusAmount: live.engine?.bonusAmount ?? data.snapshot?.bonusAmount ?? 0,
		...(data.phase === 'refunded' ? { earned: data.stake } : {}),
		paymentUrl: paymentUrl(data),
		...serializeAuthorization(data),
		lastError: data.lastError,
		...(includeReplay && data.phase !== 'pending' && data.phase !== 'expired' ? { replay: { seed: data.seed, frame: snapshot.frame, inputs: live.engine?.inputs ?? data.inputs } } : {}),
	};
}

function publishState(live: Live) {
	if (live.data.flight || live.publishing || Date.now() - (live.publishedAt ?? 0) < 100) return;
	const state = serialize(live);
	const json = JSON.stringify(state);
	if (json === live.publishedState) return;
	live.publishing = true;
	live.publishedAt = Date.now();
	void events.publishBubbleChallengeState(live.userId, state).then(() => { live.publishedState = json; })
		.catch(() => { live.publishedAt = Date.now() + 900; })
		.finally(() => { live.publishing = false; });
}

async function finish(live: Live, refund = false) {
	if (['settled', 'refunded', 'expired'].includes(live.data.phase)) return;
	// Freeze the payout intent before contacting the bank. A retry can never turn a reward into a refund.
	if (!live.data.settlement) {
		const amount = live.data.flight ? flightReward(live.data.flight, live.data.flight.score) : live.engine?.earned ?? live.data.snapshot?.earned ?? 0;
		const bonusCount = live.data.version >= 6 ? live.engine?.bonusUnits ?? live.data.snapshot?.bonusUnits ?? 0 : live.engine?.bonusPairs ?? live.data.snapshot?.bonusPairs ?? 0;
		live.data.settlement = { refund, amount, ...(live.data.version >= 5 ? { baseAmount: live.engine?.baseEarned ?? amount - (live.data.snapshot?.bonusAmount ?? 0), bonusCount } : {}) };
	}
	const intent = live.data.settlement;
	live.data.phase = intent.refund ? 'refunding' : 'settling';
	await persist(live);
	const retainedKey = live.data.apiKey;
	try {
		if (!live.data.paymentId) throw new Error('支払いを再確認しています。');
		await bank(live.data, `/${live.data.paymentId}/${intent.refund ? 'refund' : 'settle'}`, intent.refund ? {} : { amount: intent.baseAmount ?? intent.amount, ...(intent.bonusCount !== undefined ? { bonusCount: intent.bonusCount } : {}) });
		live.data.phase = intent.refund ? 'refunded' : 'settled';
		live.data.lastError = null;
		await persist(live);
		live.engine?.dispose();
		live.engine = null;
	} catch (error) {
		live.data.phase = intent.refund ? 'refunding' : 'settling';
		live.data.apiKey = retainedKey;
		live.data.lastError = error instanceof Error ? error.message : '精算を再試行しています。';
		live.retryAt = Date.now() + 10000;
		await persist(live).catch(() => {});
		return;
	}
	// Redaction is best-effort only AFTER terminal status is durable.
	live.data.apiKey = '';
	await persist(live).catch(() => {});
}

async function restore(row: Row): Promise<Live> {
	const live: Live = { ...row, engine: null, busy: false, savedAt: Date.now(), retryAt: 0 };
	if (live.data.flight && live.data.phase === 'playing' && !live.data.flight.proof) live.data.phase = 'refunding';
	if (live.data.phase === 'playing' && !live.data.flight) {
		const engine = new ChallengeEngine(live.data.seed, live.data.stake, live.data.policy, live.data.gameMode ?? 'normal', live.data.version);
		if (engine.game.GAME_VERSION !== live.data.version) {
			engine.dispose();
			live.data.phase = 'refunding';
		} else {
			engine.restore(live.data.inputs, live.data.frame);
			live.engine = engine;
			// A restart must never silently change the confirmed reward.
			if (live.data.snapshot && engine.earned !== live.data.snapshot.earned) {
				live.data.phase = 'refunding';
			}
		}
	}
	sessions.set(row.id, live);
	return live;
}

async function load(id: string, userId: string, flight = false) {
	let live = sessions.get(id);
	if (!live) {
		const found = await db.query<Row>('SELECT id,"userId",data FROM bubble_game_session WHERE id=$1 AND "userId"=$2', [id, userId]);
		if (!found.rows[0]) throw new NotFoundError();
		live = await restore(found.rows[0]);
	}
	if (live.userId !== userId || !!live.data.flight !== flight) throw new NotFoundError();
	return live;
}

async function create(userId: string, authId: string, stake: number, gameMode: ChallengeGameMode, flight = false) {
	const active = await db.query<Row>('SELECT id,"userId",data FROM bubble_game_session WHERE "userId"=$1 AND active=true', [userId]);
	if (active.rows[0]) {
		// 同時に進められる試合は1人1つ。別のゲームの試合を黙って返さない。
		if (!!active.rows[0].data.flight !== flight) throw new Error('別のゲームの試合が進行中です。先にそちらを終了してください。');
		return load(active.rows[0].id, userId, flight);
	}
	const current = await settings();
	const terms = flight ? flightTerms(current.policy, stake) : null;
	if (!(flight ? current.policy.flightEnabled : current.policy.enabled) || !current.apiKey) throw new Error('チャレンジは現在受け付けていません。');
	if (flight ? !terms : !current.policy.stakes.includes(stake)) throw new Error('参加額を選び直してください。');
	const id = randomUUID();
	const data: Stored = terms ? {
		phase: 'pending', stake, flight: { ...terms, score: 0, proof: { frame: 0, flaps: [] } }, seed: randomBytes(32).toString('hex'), policy: current.policy, apiKey: current.apiKey,
		paymentTitle: 'ぞうフライト',
		paymentDescription: `やぐらを1個通過するごとに${terms.unit}🐘（最大${terms.rewardLimit}🐘）。墜落するか、やめた時点の通過数で精算します。報酬は終了後にまとめて入金します。`,
		authId, paymentId: null, frame: 0, inputs: [], version: 1, lastSeen: Date.now(), lastError: null,
	} : {
		phase: 'pending', stake, gameMode, seed: randomBytes(32).toString('hex'), policy: current.policy, apiKey: current.apiKey,
		paymentTitle: `バブルチャレンジ (${gameMode.toUpperCase()})`,
		paymentDescription: `最大バブルの対消滅ごとに${stake}🐘（最大${current.policy.rewardMultiplier}回）。🐘の出現率は${current.policy.bonusChancePercent}％で、最初に触れたバブルを消します。消した大きさに応じて${Math.floor(stake / 100)}〜${Math.floor(stake / 100) * 10}🐘を獲得します。報酬は終了後にまとめて入金します。`,
		authId, paymentId: null, frame: 0, inputs: [], version: DropAndFusionGame.LATEST_GAME_VERSION, lastSeen: Date.now(), lastError: null, clientDriven: true,
	};
	await db.query('INSERT INTO bubble_game_session(id,"userId",data) VALUES($1,$2,$3::jsonb)', [id, userId, JSON.stringify(data)]);
	const live = await restore({ id, userId, data });
	live.busy = true;
	try { await ensurePayment(live); } finally { live.busy = false; }
	return live;
}

async function ensurePayment(live: Live) {
	if (live.data.paymentId) return;
	const data = live.data;
	let payment: BankPayment;
	try {
		payment = await bank(data, '', {
			reference: live.id, payerAuthId: data.authId, stake: data.stake,
			...(data.paymentTitle ? { title: data.paymentTitle, description: data.paymentDescription } : {}),
			rewardLimit: data.flight ? data.flight.rewardLimit : data.stake * data.policy.rewardMultiplier + (data.version < 5 ? Math.floor(data.stake * data.policy.fragmentPercent / 100) : 0),
			...(data.version >= 5 ? { bonusPercent: data.version >= 7 ? 1 : data.version >= 6 ? 5 : 25 } : {}),
		});
	} catch (error) {
		// No payment URL has been published. A definitive creation rejection can release this slot.
		// Timeouts/5xx are ambiguous and must retry the same immutable reference instead.
		if (error instanceof BankError && [400, 401, 403].includes(error.status)) await expire(live);
		throw error;
	}
	data.paymentId = payment.id;
	await persist(live);
}

async function expire(live: Live) {
	live.data.phase = 'expired';
	try { await persist(live); } catch (error) { live.data.phase = 'pending'; throw error; }
	live.data.apiKey = '';
	await persist(live).catch(() => {});
}

async function poll(live: Live, foreground = true) {
	if (foreground) live.data.lastSeen = Date.now();
	if (live.data.phase === 'pending') {
		await ensurePayment(live);
		let payment = await bank(live.data, `/${live.data.paymentId}`);
		if (payment.status === 'PENDING' && Date.parse(payment.expiresAt) <= Date.now()) {
			payment = await bank(live.data, `/${live.data.paymentId}/cancel`, {});
		}
		if (['PAID', 'STARTED'].includes(payment.status)) {
			if (!live.data.paidSeenAt) { live.data.paidSeenAt = Date.now(); await persist(live); }
			if (foreground) {
				await bank(live.data, `/${live.data.paymentId}/start`, {});
				if (!live.data.flight) live.engine = new ChallengeEngine(live.data.seed, live.data.stake, live.data.policy, live.data.gameMode ?? 'normal', live.data.version);
				live.data.phase = 'playing';
				live.data.clockFrame = 0;
				live.data.clockAt = Date.now();
				await persist(live);
			} else if (Date.now() - live.data.paidSeenAt > 5 * 60 * 1000) {
				// A paid player who never returned to start receives their fee back.
				await finish(live, true);
			}
		} else if (payment.status === 'CANCELLED') {
			await expire(live);
		}
		live.retryAt = Date.now() + 1500;
	}
}

async function handlePaymentAuthorization(live: Live, body: Record<string, unknown>) {
	if (live.data.phase === 'pending') {
		if (!live.data.authorizationCheckedAt || Date.now() - live.data.authorizationCheckedAt > 15000 || body.action === 'pay' || body.action === 'authorize') await refreshAuthorization(live);
		if (body.action === 'pay') {
			if (typeof body.authorizationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.authorizationId)) throw new Error('支払い許可を再確認してください。');
			try {
				await paymentAuthorization(live, `/payments/${live.data.paymentId}/approve-with-authorization`, { authorizationId: body.authorizationId });
			} catch (error) {
				await refreshAuthorization(live).catch(() => {});
				throw error;
			}
			await poll(live);
		}
		if (body.action === 'authorize') {
			if (!Number.isSafeInteger(body.additionalAmount) || Number(body.additionalAmount) < 1 || Number(body.additionalAmount) > 1000000) throw new Error('追加する許可枠を確認してください。');
			const amount = body.additionalAmount as number;
			const grant = live.data.authorization;
			const authorizationId = grant && grant.perPaymentLimit >= live.data.stake ? grant.id : null;
			if (!live.data.authorizationRequest || live.data.authorizationRequest.amount !== amount || live.data.authorizationRequest.authorizationId !== authorizationId ||
				(live.data.authorizationRequest.expiresAt && Date.parse(live.data.authorizationRequest.expiresAt) <= Date.now())) {
				live.data.authorizationRequest = { reference: randomUUID(), amount, authorizationId };
				await persist(live);
			}
			const result = await paymentAuthorization<{ confirmationUrl: string; expiresAt: string }>(live, '/payment-authorizations/requests', {
				reference: live.data.authorizationRequest.reference, paymentId: live.data.paymentId, additionalAmount: amount,
				...(authorizationId ? { authorizationId } : {}), perPaymentLimit: Math.max(500, live.data.stake), validDays: 30,
			});
			live.data.authorizationUrl = result.confirmationUrl;
			live.data.authorizationRequest.expiresAt = result.expiresAt;
			await persist(live);
		}
	}
	if (body.action === 'cancel' && live.data.phase === 'pending') {
		// 未払いのまま参加をやめる。銀行側で支払い済みだったときは、そのまま開始へ進める。
		const payment = live.data.paymentId ? await bank(live.data, `/${live.data.paymentId}/cancel`, {}) : null;
		if (!payment || payment.status === 'CANCELLED') await expire(live); else await poll(live);
	}
}

async function handleFlight(body: Record<string, unknown>, userId: string) {
	const current = await settings();
	const reply = (live: Live | null) => ({
		enabled: current.policy.flightEnabled && !!current.apiKey, rewardMultiplier: current.policy.flightRewardMultiplier,
		tiers: flightTiers(current.policy), session: live ? serializeFlight(live) : null,
	});
	if (body.action === 'config') return reply(null);
	let live: Live;
	if (body.action === 'create') {
		if (typeof body.authId !== 'string' || !body.authId || body.authId.length > 128 || !Number.isSafeInteger(body.stake)) throw new Error('連携アカウントまたは参加額を確認してください。');
		live = await create(userId, body.authId, body.stake as number, 'normal', true);
	} else {
		if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)) throw new Error('試合IDが正しくありません。');
		live = await load(body.id, userId, true);
	}
	if (live.busy) {
		if (body.action === 'poll' || body.action === 'create') return reply(live);
		throw new Error('試合情報を同期しています。');
	}
	live.busy = true;
	try {
		if (body.action === 'poll' || body.action === 'create') await poll(live);
		await handlePaymentAuthorization(live, body);
		if ((body.action === 'progress' || body.action === 'finish') && live.data.phase === 'playing') {
			if (!live.data.flight!.proof) { await finish(live, true); return reply(live); }
			if (body.frame !== undefined || body.flaps !== undefined || body.action === 'progress') {
				const maxFrame = Math.floor((Date.now() - (live.data.clockAt ?? Date.now())) * 60 / 1000) + 120;
				if (!Number.isSafeInteger(body.frame) || (body.frame as number) > maxFrame || !Array.isArray(body.flaps)) throw new Error('操作記録の時刻が正しくありません。');
				const verified = replayFlight(live.data.seed, live.data.flight!.level, body.frame as number, body.flaps as number[], live.data.flight!.proof);
				live.data.flight!.score = verified.score;
				live.data.flight!.proof = { frame: verified.frame, flaps: [...verified.flaps] };
			}
			live.data.lastSeen = Date.now();
			if (body.action === 'progress') await persist(live);
		}
		if (body.action === 'finish' && (live.data.phase === 'playing' || live.data.phase === 'settling')) await finish(live);
		return reply(live);
	} finally { live.busy = false; }
}

async function handle(body: Record<string, unknown>) {
	const userId = String(body.userId ?? '');
	if (!/^[a-zA-Z0-9]{1,32}$/.test(userId)) throw new Error('認証情報が正しくありません。');
	if (body.game === 'flight') return handleFlight(body, userId);
	if (body.action === 'sync') {
		if (Date.now() - (lastSync.get(userId) ?? 0) < 250) throw new Error('操作記録を同期しています。');
		lastSync.set(userId, Date.now());
	}
	const current = await settings();
	if (body.action === 'config') return { enabled: current.policy.enabled && !!current.apiKey, settings: current.policy, session: null };
	let live: Live;
	if (body.action === 'create') {
		if (typeof body.authId !== 'string' || !body.authId || body.authId.length > 128 || !Number.isSafeInteger(body.stake)) throw new Error('連携アカウントまたは参加額を確認してください。');
		const gameMode = body.gameMode ?? 'normal';
		if (!challengeGameModes.includes(gameMode as ChallengeGameMode)) throw new Error('プレイスタイルを選び直してください。');
		live = await create(userId, body.authId, body.stake as number, gameMode as ChallengeGameMode);
	} else {
		if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)) throw new Error('試合IDが正しくありません。');
		live = await load(body.id, userId);
	}
	if (body.action === 'heartbeat') live.data.lastSeen = Date.now();
	if (live.busy) {
		if (body.action === 'poll' || body.action === 'create' || body.action === 'heartbeat') return { enabled: current.policy.enabled && !!current.apiKey, settings: current.policy, session: serialize(live) };
		throw new Error('試合情報を同期しています。');
	}
	live.busy = true;
	try {
		if (body.action === 'poll' || body.action === 'resume' || body.action === 'create' || body.action === 'heartbeat') await poll(live);
		await handlePaymentAuthorization(live, body);
		if (body.action === 'resume' && live.data.phase === 'playing') {
			// Existing paid games switch at their last verified frame, without charging again.
			if (!live.data.clientDriven || live.data.clockAt === undefined) {
				live.data.clockFrame = live.engine!.game.frame;
				live.data.clockAt = Date.now();
			}
			live.data.clientDriven = true;
			await persist(live);
		}
		if (body.action === 'sync' || (body.action === 'finish' && live.data.clientDriven && live.data.phase === 'playing')) {
			if (live.data.phase !== 'playing') return { enabled: current.policy.enabled && !!current.apiKey, settings: current.policy, session: serialize(live) };
			if (!live.data.clientDriven || !live.engine) throw new Error('試合を再接続してください。');
			const maxFrame = (live.data.clockFrame ?? 0) + Math.floor((Date.now() - (live.data.clockAt ?? Date.now())) * 240 / 1000) + 240;
			if (!Number.isSafeInteger(body.frame) || (body.frame as number) > maxFrame || !Array.isArray(body.inputs)) throw new Error('操作記録の時刻が正しくありません。');
			live.engine.advance(body.inputs as ChallengeInput[], body.frame as number);
			live.data.lastSeen = Date.now();
			await persist(live);
			if (live.engine.ended) await finish(live);
		}
		if (body.action === 'input') {
			if (live.data.clientDriven) throw new Error('ゲーム画面を再読み込みしてください。');
			if (live.persistenceFailed) throw new Error('試合記録の保存を再試行しています。');
			if (live.data.phase !== 'playing' || !live.engine) throw new Error('この試合は操作できません。');
			if (!Number.isSafeInteger(body.sequence) || !['drop', 'hold'].includes(String(body.operation)) || typeof body.x !== 'number' || !Number.isFinite(body.x) || body.x < 0 || body.x > 450) throw new Error('操作が正しくありません。');
			live.engine.input(body.sequence as number, body.operation as 'drop' | 'hold', body.x);
			live.data.lastSeen = Date.now();
			await persist(live);
		}
		if (body.action === 'finish') {
			if (live.data.phase === 'playing' || live.data.phase === 'settling') await finish(live);
		}
		return { enabled: current.policy.enabled && !!current.apiKey, settings: current.policy, session: serialize(live, body.action === 'resume') };
	} finally { live.busy = false; }
}

// Restore only active games. Terminal records remain in PostgreSQL for receipts.
for (const row of (await db.query<Row>('SELECT id,"userId",data FROM bubble_game_session WHERE active=true')).rows) await restore(row);

const timer = setInterval(() => {
	for (const live of sessions.values()) {
		if (live.busy) continue;
		if (live.data.phase === 'playing' && live.data.flight) {
			// 報告が途絶えた飛行は、最後に届いた通過数で精算する。
			if (Date.now() - live.data.lastSeen > live.data.policy.idleSeconds * 1000) {
				live.busy = true;
				void finish(live).catch(() => { live.retryAt = Date.now() + 10000; }).finally(() => { live.busy = false; });
			}
		} else if (live.data.phase === 'playing' && live.engine) {
			if (!live.persistenceFailed && !live.data.clientDriven) live.engine.tick();
			const done = live.engine.ended || Date.now() - live.data.lastSeen > live.data.policy.idleSeconds * 1000;
			if (done || Date.now() - live.savedAt > 1000) {
				live.busy = true;
				void (done ? finish(live) : persist(live)).then(() => { live.persistenceFailed = false; }).catch(() => { live.persistenceFailed = true; }).finally(() => { live.busy = false; });
			}
		} else if (['settling', 'refunding'].includes(live.data.phase) && live.retryAt <= Date.now()) {
			live.busy = true;
			void finish(live, live.data.phase === 'refunding').catch(() => { live.retryAt = Date.now() + 10000; }).finally(() => { live.busy = false; });
		} else if (live.data.phase === 'pending' && live.retryAt <= Date.now()) {
			live.busy = true;
			void poll(live, false).catch(() => { live.retryAt = Date.now() + 10000; }).finally(() => { live.busy = false; });
		} else if (['settled', 'refunded', 'expired'].includes(live.data.phase) && Date.now() - live.data.lastSeen > 60000) {
			sessions.delete(live.id);
		}
		publishState(live);
	}
}, 1000 / 60);

const server = createServer(async (req, res) => {
	res.setHeader('Content-Type', 'application/json');
	res.setHeader('Cache-Control', 'no-store');
	const token = req.headers['x-bubble-secret'];
	if (typeof token !== 'string' || Buffer.byteLength(token) !== Buffer.byteLength(secret) || !timingSafeEqual(Buffer.from(token), Buffer.from(secret))) {
		res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' })); return;
	}
	if (req.method !== 'POST' || req.url !== '/command') { res.writeHead(404).end('{}'); return; }
	try {
		let raw = '';
		for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 65536) throw new Error('Request too large'); }
		const body = JSON.parse(raw) as Record<string, unknown>;
		const user = String(body.userId);
		if ((queuedCommands.get(user) ?? 0) >= 4) throw new Error('試合情報を同期しています。');
		queuedCommands.set(user, (queuedCommands.get(user) ?? 0) + 1);
		const previous = userLocks.get(user) ?? Promise.resolve();
		const next = previous.catch(() => {}).then(() => handle(body));
		userLocks.set(user, next);
		try { res.end(JSON.stringify(await next)); } finally {
			const remaining = (queuedCommands.get(user) ?? 1) - 1;
			if (remaining) queuedCommands.set(user, remaining); else queuedCommands.delete(user);
			if (userLocks.get(user) === next) userLocks.delete(user);
		}
	} catch (error) {
		res.writeHead(400).end(JSON.stringify({ notFound: error instanceof NotFoundError, error: error instanceof Error && !/sql|password|token|postgres/i.test(error.message) ? error.message : '試合情報を確認できませんでした。' }));
	}
});
server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.listen(Number(process.env.BUBBLE_WORKER_PORT ?? 54831), process.env.BUBBLE_WORKER_HOST ?? '127.0.0.1', () => console.log('Bubble worker ready'));

async function shutdown() {
	clearInterval(timer);
	server.close();
	for (const live of sessions.values()) if (!live.busy && live.data.phase === 'playing') await persist(live);
	await leader.release();
	await db.end();
	redis.disconnect();
	process.exit(0);
}

process.on('SIGINT', () => { void shutdown(); });
process.on('SIGTERM', () => { void shutdown(); });
