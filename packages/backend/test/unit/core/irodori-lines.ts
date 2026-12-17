/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { afterEach, expect, test, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import type { Config } from '@/config.js';
import type { MiLocalUser } from '@/models/User.js';
import { japanDay, prize, start } from '@/core/irodori-game.js';
import Irodori from '@/server/api/endpoints/irodori-lines.js';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

function setup() {
	vi.stubEnv('IRODORI_TRANSFER_KEY', 'fixture');
	vi.stubEnv('KANA_BANK_URL', 'https://bank.example.org');
	vi.stubEnv('KANA_AUTH_URL', 'https://auth.example.org');
	const game = {
		id: 'daily', day: japanDay(), board: start(12345), walletId: 'wallet' as string | null,
		pending: false, finished: false, receipt: null,
	};
	const repo = { findOneBy: async () => game, findOne: async () => game, update: vi.fn(), save: vi.fn() };
	const db = {
		getRepository: () => repo,
		transaction: (fn: (manager: unknown) => Promise<unknown>) => fn(db),
	} as unknown as DataSource;
	const api = new Irodori(db, { url: 'https://local.example.org' } as Config);
	const request = vi.fn();
	vi.stubGlobal('fetch', request);
	const call = (params: Record<string, unknown>) => api.exec(params, { id: 'test' } as MiLocalUser, null);
	return { game, request, call };
}

test('40 points per step with a daily cap', () => {
	expect([0, 20, 39, 40, 79, 80, 120, 159, 239, 240, 241, 1200].map(prize))
		.toEqual([0, 0, 0, 100, 100, 200, 300, 300, 500, 600, 600, 600]);
});

test('rejects stale or illegal moves, ignores supplied scores and closes a round only once', async () => {
	const { game, request, call } = setup();
	const move = { action: 'move', id: game.id, turn: 0, from: game.board.star + 18, to: game.board.star, score: 1000 };
	await expect(call({ ...move, to: move.from })).resolves.toMatchObject({ moved: false });
	await expect(call({ ...move, id: 'old' })).resolves.toMatchObject({ moved: false });
	await expect(call(move)).resolves.toMatchObject({ moved: true, board: { moves: 1, score: 20 } });
	await expect(call(move)).resolves.toMatchObject({ moved: false, board: { moves: 1, score: 20 } });
	await expect(call({ ...move, action: 'finish', turn: 1 })).resolves.toMatchObject({ finished: true, reward: 0 });
	await expect(call({ ...move, turn: 1 })).resolves.toMatchObject({ moved: false, finished: true });
	expect(request).not.toHaveBeenCalled();
});

test('a lost receipt is retried with one stable key and a server-calculated amount', async () => {
	const { game, request, call } = setup();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	Object.assign(game.board, { moves: 52, score: 140 });
	request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json({ transactionId: 42 }));
	const finish = { action: 'finish', id: game.id, turn: 52 };
	await expect(call(finish)).resolves.toMatchObject({ finished: true, reward: 300, pending: true });
	await expect(call(finish)).resolves.toMatchObject({ finished: true, reward: 300, pending: false });
	await call({ action: 'show' });
	expect(request).toHaveBeenCalledTimes(2);
	expect(request.mock.calls[0][1].body).toBe(request.mock.calls[1][1].body);
	expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
		recipientId: 'account:wallet', amount: 300, idempotencyKey: 'irodori:daily',
	});
});

test.each([true, false])('checks wallet before the last spawn, linked=%s', async linked => {
	const { game, request, call } = setup();
	game.walletId = null;
	game.board.score = 150;
	game.board.cells = Array.from({ length: 81 }, (_, i) => i % 7 + 1);
	game.board.cells[1] = 0;
	request.mockResolvedValueOnce(Response.json({ success: linked, data: { id: 'u' } }))
		.mockResolvedValueOnce(Response.json({ id: 'wallet' }))
		.mockResolvedValueOnce(Response.json({ transactionId: 12 }));
	await expect(call({ action: 'move', id: game.id, from: 0, to: 1, turn: 0 })).resolves.toMatchObject({
		finished: true, reward: linked ? 300 : 0, pending: false, hasWallet: linked,
	});
	await call({ action: 'show' });
	expect(request).toHaveBeenCalledTimes(linked ? 3 : 1);
});
