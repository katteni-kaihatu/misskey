/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { MiIrodoriRound } from '@/models/IrodoriRound.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { japanDay, play, prize, start } from '@/core/irodori-game.js';
import { validServiceUrl } from '@/core/bubble-challenge/proxy.js';
import { resolveGameWallet } from '@/core/game-wallet.js';

const text = { type: 'string', optional: false, nullable: false } as const;
const flag = { type: 'boolean', optional: false, nullable: false } as const;
const count = { type: 'integer', optional: false, nullable: false } as const;
const numbers = { type: 'array', items: count, optional: false, nullable: false } as const;

export const meta = {
	tags: ['games'],
	requireCredential: true,
	secure: true,
	prohibitMoved: true,
	limit: { duration: 10000, max: 60 },
	errors: {
		unavailable: { id: 'ea99a3d1-ed7b-4dd4-9f74-5e0fcd2461b4', code: 'IRODORI_UNAVAILABLE', message: 'Game temporarily unavailable.' },
		duplicate: { id: '19db2082-3267-4a25-a62e-5c788149ba95', code: 'IRODORI_LINKED', message: 'This wallet already has a round today.' },
	},
	res: {
		type: 'object', optional: false, nullable: false,
		properties: {
			id: text, day: text, finished: flag, pending: flag, reward: count, hasWallet: flag, moved: flag,
			board: {
				type: 'object', optional: false, nullable: false,
				properties: {
					cells: numbers, next: numbers, score: count, star: count, moves: count, seed: count,
					bonuses: count, removed: count, history: numbers,
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		action: { type: 'string', enum: ['show', 'move', 'finish'] },
		id: { type: 'string', maxLength: 36 },
		turn: { type: 'integer', minimum: 0 },
		from: { type: 'integer', minimum: 0, maximum: 80 },
		to: { type: 'integer', minimum: 0, maximum: 80 },
	},
	required: ['action'],
} as const;

function settings() {
	const secret = process.env.IRODORI_TRANSFER_KEY;
	const bank = process.env.KANA_BANK_URL;
	const auth = process.env.KANA_AUTH_URL;
	if (!secret || !bank || !auth) return null;
	return { secret, bank: validServiceUrl(bank), auth: validServiceUrl(auth) };
}

type Settings = NonNullable<ReturnType<typeof settings>>;

async function settle(db: DataSource, config: Settings, game: MiIrodoriRound) {
	if (!game.finished || !game.pending || !game.walletId || game.receipt != null) return;
	const amount = prize(game.board.score);
	if (!amount) return;
	try {
		const res = await fetch(config.bank + '/transaction', {
			method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
			headers: { Authorization: 'Bearer ' + config.secret, 'Content-Type': 'application/json' },
			body: JSON.stringify({
				recipientId: 'account:' + game.walletId, amount,
				idempotencyKey: 'irodori:' + game.id, memo: 'いろ玉さんぽ ' + game.day,
			}),
		});
		if (!res.ok) throw new Error();
		const { transactionId } = await res.json() as { transactionId: number };
		if (!Number.isSafeInteger(transactionId) || transactionId <= 0) throw new Error();
		await db.getRepository(MiIrodoriRound).update({ id: game.id, pending: true }, { receipt: transactionId, pending: false });
		game.pending = false;
		game.receipt = transactionId;
	} catch {
		console.warn('Irodori payout pending', game.id);
	}
}

function finish(game: MiIrodoriRound) {
	game.finished = true;
	game.pending = !!game.walletId && prize(game.board.score) > 0;
}

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> implements OnModuleInit, OnModuleDestroy { // eslint-disable-line import/no-default-export
	private timer?: NodeJS.Timeout;
	private running = false;

	constructor(@Inject(DI.db) private readonly db: DataSource, @Inject(DI.config) config: Config) {
		super(meta, paramDef, async (ps, me) => {
			const options = settings();
			if (!options) throw new ApiError(meta.errors.unavailable);
			const day = japanDay();
			const where = { day, userId: me.id };
			const repo = db.getRepository(MiIrodoriRound);
			const prior = await repo.findOneBy(where);
			// An unlinked player can link on return. Never change a bound account or a closed game.
			const canFinish = ps.action !== 'move' || (prior?.board.cells.filter(c => !c).length ?? 0) <= 3;
			const linked = !prior || (!prior.walletId && !prior.finished && canFinish)
				? await resolveGameWallet(options, config.url, me.id).catch(() => { throw new ApiError(meta.errors.unavailable); })
				: null;
			if (!prior) {
				await repo.createQueryBuilder().insert().values({
					...where, ...linked, id: randomUUID(), board: start(Number(day.replaceAll('-', ''))),
				}).orIgnore().execute();
			}
			let moved = false;
			const game = await db.transaction(async manager => {
				const rounds = manager.getRepository(MiIrodoriRound);
				const current = await rounds.findOne({ where, lock: { mode: 'pessimistic_write' } });
				if (!current) throw new ApiError(meta.errors.duplicate);
				if (current.finished || japanDay() !== day) return current;
				if (linked && !current.walletId) {
					try {
						await rounds.update(current.id, linked);
						Object.assign(current, linked);
					} catch (err) {
						if (isDuplicateKeyValueError(err)) throw new ApiError(meta.errors.duplicate);
						throw err;
					}
				}
				if (current.id !== ps.id || current.board.moves !== ps.turn) return current;
				if (ps.action === 'move' && ps.from != null && ps.to != null) {
					const move = play(current.board, ps.from, ps.to);
					if (!move) return current;
					current.board = move.board;
					moved = true;
					if (current.board.cells.every(Boolean)) finish(current);
				} else if (ps.action === 'finish' && current.board.moves > 0) {
					finish(current);
				} else {
					return current;
				}
				await rounds.save(current);
				return current;
			});
			await settle(db, options, game);
			return {
				id: game.id, day, moved, board: game.board, finished: game.finished, pending: game.pending,
				hasWallet: !!game.walletId, reward: game.walletId ? prize(game.board.score) : 0,
			};
		});
	}

	public onModuleInit(): void {
		const config = settings();
		if (!config) return;
		this.timer = setInterval(() => {
			if (this.running) return;
			this.running = true;
			void this.retry(config).catch(() => {
				console.warn('Could not settle previous Irodori games');
			}).finally(() => {
				this.running = false;
			});
		}, 60000);
		this.timer.unref();
	}

	private async retry(config: Settings) {
		const repo = this.db.getRepository(MiIrodoriRound);
		// Close unfinished days atomically. No transfer happens before this update commits.
		await repo.createQueryBuilder().update().set({
			finished: true,
			pending: () => `"walletId" IS NOT NULL AND ("board"->>'score')::integer >= 40`,
		}).where('NOT finished AND day < :today', { today: japanDay() }).execute();
		let cursor: string | undefined;
		for (;;) {
			const query = repo.createQueryBuilder('g').where({ pending: true });
			if (cursor) query.andWhere('g.id > :cursor', { cursor });
			const page = await query.orderBy('g.id').take(20).getMany();
			for (const game of page) await settle(this.db, config, game);
			if (page.length < 20) break;
			cursor = page[page.length - 1].id;
		}
	}

	public onModuleDestroy(): void {
		clearInterval(this.timer);
	}
}
