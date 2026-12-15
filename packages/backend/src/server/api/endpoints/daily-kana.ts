/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import type { Config } from '@/config.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { MiKanaRound } from '@/models/KanaRound.js';
import { answerFor, directionHints, evaluate, japanPuzzle, normalizeGuess, rewards } from '@/core/kana/game.js';
import { validServiceUrl } from '@/core/bubble-challenge/proxy.js';

const string = { type: 'string', optional: false, nullable: false } as const;
const flag = { type: 'boolean', optional: false, nullable: false } as const;

export const meta = {
	tags: ['games'],
	requireCredential: true,
	secure: true,
	prohibitMoved: true,
	limit: { duration: 10000, max: 30 },
	errors: {
		unavailable: { id: 'b4a6415d-b6ed-45b3-a73c-46b9183f7f6f', code: 'KANA_UNAVAILABLE', message: 'Daily game unavailable.' },
		link: { id: '0ba77b77-3263-4e29-8cac-606c11218638', code: 'KANA_LINK_REQUIRED', message: 'Link a bank account.' },
	},
	res: {
		type: 'object', optional: false, nullable: false,
		properties: {
			id: string, day: string, afternoon: flag, pending: flag, invalid: flag,
			hasWallet: flag, won: flag,
			guesses: { type: 'array', items: string, optional: false, nullable: false },
			marks: { type: 'array', items: string, optional: false, nullable: false },
			hints: { type: 'array', items: string, optional: false, nullable: false, description: 'One string per guess. ↔ indicates the same vowel, ↕ the same kana column, and . no hint.' },
			answer: { ...string, nullable: true },
			reward: { type: 'integer', optional: false, nullable: false },
			receipt: { type: 'integer', optional: false, nullable: true },
			schedule: { type: 'array', items: { type: 'integer', optional: false, nullable: false }, optional: false, nullable: false },
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		action: { type: 'string', enum: ['show', 'guess'] },
		id: { type: 'string', maxLength: 36 },
		turn: { type: 'integer', minimum: 0, maximum: rewards.length },
		word: { type: 'string', maxLength: 32 },
	},
	required: ['action'],
} as const;

function setup(config: Config) {
	const secret = process.env.KANA_TRANSFER_KEY;
	const auth = process.env.KANA_AUTH_URL;
	const bank = process.env.KANA_BANK_URL;
	const seed = process.env.KANA_PUZZLE_SEED;
	if (!secret || !auth || !bank || !seed) return null;
	return { secret, seed, auth: validServiceUrl(auth), bank: validServiceUrl(bank) };
}

type Settings = NonNullable<ReturnType<typeof setup>>;

async function findWallet(settings: Settings, authId: string) {
	const response = await fetch(settings.bank + '/user/auth/' + encodeURIComponent(authId), { signal: AbortSignal.timeout(5000) });
	if (response.status === 404) return null;
	if (!response.ok) throw new Error();
	const wallet = await response.json() as { id?: string; role?: string };
	if (!wallet.id || typeof wallet.id !== 'string' || wallet.id.length > 128) throw new Error();
	return wallet.role === 'BOT' ? null : wallet.id;
}

async function linkedAccount(settings: Settings, host: string, userId: string, previous?: string | null) {
	const query = new URLSearchParams({ misskeyId: userId, misskeyHost: host });
	try {
		if (previous) {
			const walletId = await findWallet(settings, previous);
			return walletId ? { authId: previous, walletId } : null;
		}
		const r = await fetch(settings.auth + '/api/user/search?' + query, { signal: AbortSignal.timeout(5000) });
		if (!r.ok) throw new Error();
		const identity = await r.json() as { success: boolean; data?: { id?: string } };
		if (identity.success === false) return null;
		const id = identity.data?.id;
		if (!identity.success || typeof id !== 'string' || !id || id.length > 128) throw new Error();
		const walletId = await findWallet(settings, id);
		return walletId ? { authId: id, walletId } : null;
	} catch {
		throw new ApiError(meta.errors.unavailable);
	}
}

function won(game: MiKanaRound) {
	return game.guesses.at(-1) === game.answer;
}

async function settle(db: DataSource, settings: Settings, game: MiKanaRound) {
	if (!game.walletId || !game.pending || !won(game)) return;
	const amount = rewards[game.guesses.length - 1];
	if (!amount) return;
	try {
		const response = await fetch(settings.bank + '/transaction', {
			method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
			headers: { Authorization: 'Bearer ' + settings.secret, 'Content-Type': 'application/json' },
			body: JSON.stringify({
				recipientId: 'account:' + game.walletId,
				amount,
				memo: 'ことば日和 ' + game.day + (game.afternoon ? ' 午後' : ' 午前'),
				idempotencyKey: 'kana:' + game.id,
			}),
		});
		if (!response.ok) {
			console.warn('Kana payout pending', game.id, response.status);
			return;
		}
		const { transactionId } = await response.json() as { transactionId: number };
		if (!Number.isSafeInteger(transactionId) || transactionId < 1) return;
		await db.getRepository(MiKanaRound).update({ id: game.id, pending: true }, { receipt: transactionId, pending: false });
		game.receipt = transactionId;
		game.pending = false;
	} catch {
		// The durable pending row is retried with the same bank reference.
	}
}

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> implements OnModuleInit, OnModuleDestroy { // eslint-disable-line import/no-default-export
	private timer?: NodeJS.Timeout;
	private retrying = false;

	constructor(@Inject(DI.db) private readonly db: DataSource, @Inject(DI.config) private readonly config: Config) {
		super(meta, paramDef, async (ps, me) => {
			const settings = setup(config);
			if (!settings) throw new ApiError(meta.errors.unavailable);
			const puzzle = japanPuzzle();
			const where = { ...puzzle, userId: me.id };
			const repo = db.getRepository(MiKanaRound);
			const before = await repo.findOneBy(where);
			// Check outside the row lock. A completed round never acquires a wallet retroactively.
			const checkWallet = !before || (!before.walletId && !won(before) && before.guesses.length < rewards.length);
			const linked = checkWallet ? await linkedAccount(settings, config.url, me.id, before?.authId) : null;
			if (!before) {
				await repo.createQueryBuilder().insert().values({
					...where, ...linked, id: randomUUID(), answer: answerFor(puzzle, settings.seed),
				}).orIgnore().execute();
			}

			let invalid = false;
			const game = await db.transaction(async manager => {
				const rounds = manager.getRepository(MiKanaRound);
				const current = await rounds.findOne({ where, lock: { mode: 'pessimistic_write' } });
				if (!current) throw new ApiError(meta.errors.link);
				if (linked && !current.walletId && !won(current) && current.guesses.length < rewards.length) {
					try {
						await rounds.update(current.id, linked);
						current.authId = linked.authId;
						current.walletId = linked.walletId;
					} catch (err) {
						if (isDuplicateKeyValueError(err)) throw new ApiError(meta.errors.link);
						throw err;
					}
				}
				// Ignore stale tabs, double submits and requests crossing noon or midnight.
				if (current.id !== ps.id || current.guesses.length !== ps.turn || current.pending) return current;
				const now = japanPuzzle();
				if (now.day !== puzzle.day || now.afternoon !== puzzle.afternoon) return current;
				if (ps.action === 'guess' && !won(current) && current.guesses.length < rewards.length) {
					const word = normalizeGuess(ps.word ?? '');
					if (!word || current.guesses.includes(word)) {
						invalid = true;
					} else {
						current.guesses.push(word);
						current.pending = current.walletId !== null && won(current);
						await rounds.save(current);
					}
				}
				return current;
			});
			await settle(db, settings, game);
			const marks = game.guesses.map(word => evaluate(game.answer, word));
			return {
				id: game.id, ...puzzle, guesses: game.guesses, schedule: rewards, invalid,
				marks,
				hints: game.guesses.map((word, row) => directionHints(game.answer, word, marks[row])),
				answer: won(game) || game.guesses.length === rewards.length ? game.answer : null,
				pending: game.pending, receipt: game.receipt,
				hasWallet: game.walletId !== null || game.receipt != null, won: won(game),
				reward: (game.walletId || game.receipt) && won(game) ? rewards[game.guesses.length - 1] : 0,
			};
		});
	}

	public onModuleInit(): void {
		const settings = setup(this.config);
		if (!settings) return;
		this.timer = setInterval(() => {
			if (this.retrying) return;
			this.retrying = true;
			void this.retry(settings).catch(() => {
				console.warn('Could not load pending kana payouts');
			}).finally(() => {
				this.retrying = false;
			});
		}, 60000);
		this.timer.unref();
	}

	private async retry(settings: Settings): Promise<void> {
		const repo = this.db.getRepository(MiKanaRound);
		let cursor: string | undefined;
		for (;;) {
			const query = repo.createQueryBuilder('r').where({ pending: true });
			if (cursor) query.andWhere('r.id > :cursor', { cursor });
			const page = await query.orderBy('r.id').take(20).getMany();
			for (const game of page) await settle(this.db, settings, game);
			if (page.length < 20) return;
			cursor = page[page.length - 1].id;
		}
	}

	public onModuleDestroy(): void {
		clearInterval(this.timer);
	}
}
