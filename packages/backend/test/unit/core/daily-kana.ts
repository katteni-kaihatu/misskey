/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { answerFor, directionHints, evaluate, japanDay, normalizeGuess, rewards } from '@/core/kana/game.js';
import type { DataSource } from 'typeorm';
import type { Config } from '@/config.js';
import type { MiLocalUser } from '@/models/User.js';
import KanaEndpoint from '@/server/api/endpoints/daily-kana.js';
import { answers, guesses } from '@/core/kana/words.js';

describe('ことば日和', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	test('resets at midnight JST', () => {
		const boundary = Date.parse('2026-12-15T00:00:00+09:00');
		expect(japanDay(boundary - 1)).toBe('2026-12-14');
		expect(japanDay(boundary)).toBe('2026-12-15');
		expect(answerFor('2026-12-15', 'key')).toBe(answerFor('2026-12-15', 'key'));
		expect(rewards).toEqual([600, 500, 400, 300, 200, 100]);
	});

	test('rejects reset as an invalid action', async () => {
		const endpoint = new KanaEndpoint({} as DataSource, { url: 'https://example.org' } as Config);
		await expect(endpoint.exec({ action: 'reset' }, { id: 'test' } as MiLocalUser, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
	});

	test.each(['unlinked', 'missing', 'outage', 'linked'])('checks wallet before a winning guess (%s)', async status => {
		vi.stubEnv('KANA_BANK_KEY', 'test');
		vi.stubEnv('KANA_PUZZLE_SEED', 'test');
		vi.stubEnv('KANA_AUTH_URL', 'https://auth.example.org');
		vi.stubEnv('KANA_BANK_URL', 'https://bank.example.org');
		const request = vi.fn()
			.mockResolvedValueOnce(Response.json({ success: status !== 'unlinked', data: { id: 'linked-id' } }))
			.mockResolvedValueOnce(Response.json({ id: 'wallet' }, { status: status === 'missing' ? 404 : status === 'outage' ? 503 : 200 }))
			.mockResolvedValueOnce(Response.json({ transactionId: 13, amount: 500 }));
		vi.stubGlobal('fetch', request);
		const game = { id: 'round', authId: null, pending: false, receipt: null, guesses: ['さくらもち'], answer: 'かきごおり' };
		const rounds = { findOneBy: async () => game, findOne: async () => game, update: vi.fn(), save: vi.fn() };
		const db = {
			getRepository: () => rounds,
			transaction: (fn: (manager: unknown) => Promise<unknown>) => fn(db),
		} as unknown as DataSource;
		const endpoint = new KanaEndpoint(db, { url: 'https://example.org' } as Config);
		const user = { id: 'test' } as MiLocalUser;
		const guess = endpoint.exec({ action: 'guess', word: game.answer, id: game.id, turn: 1 }, user, null);
		if (status === 'outage') {
			await expect(guess).rejects.toMatchObject({ code: 'KANA_UNAVAILABLE' });
			expect(rounds.save).not.toHaveBeenCalled();
			return;
		}
		const linked = status === 'linked';
		const result = { won: true, hasWallet: linked, pending: false, reward: linked ? 500 : 0, receipt: linked ? 13 : null };
		await expect(guess).resolves.toMatchObject(result);
		await expect(endpoint.exec({ action: 'show' }, user, null)).resolves.toMatchObject(result);
		expect(request).toHaveBeenCalledTimes(linked ? 3 : status === 'missing' ? 2 : 1);
	});

	test('accepts all answers, composed and halfwidth input', () => {
		expect(guesses.size).toBeGreaterThan(28000);
		expect([...guesses].every(word => /^[ぁ-ゖ]{5}$/.test(word))).toBe(true);
		expect(answers.every(word => normalizeGuess(word) === word)).toBe(true);
		expect(new Set(answers).size).toBe(answers.length);
		expect(normalizeGuess(' ｶｷｺﾞｵﾘ ')).toBe('かきごおり');
		expect(normalizeGuess('あああああ')).toBeNull();
		expect(normalizeGuess('かたつむ')).toBeNull();
	});

	test('reserves exact matches before allocating repeated letters', () => {
		expect(evaluate('かきごおり', 'かきごおり')).toBe('◎◎◎◎◎');
		expect(evaluate('かきごおり', 'りりりりり')).toBe('××××◎');
		expect(evaluate('たまごやき', 'ききききた')).toBe('△×××△');
		expect(evaluate('かたつむり', 'かきごおり')).toBe('◎×××◎');
	});

	test.each([
		['しょうでん', 'りょうきん', '↔....'],
		['しょうでん', 'しょうだん', '...↕.'],
		['しょうでん', 'しょうでん', '.....'],
		['りしんごう', 'ししっぽん', '↔..↔.'],
		['あいうえお', 'やぴゅでを', '↔↔↔↔↔'],
		['かきごおり', 'きかがんっ', '..↕..'],
		['きゃっぷが', 'きょつぱか', '.↕.↕↔'],
	])('gives hints only for gray tiles in %s guessed as %s', (answer, guess, expected) => {
		expect(directionHints(answer, guess, evaluate(answer, guess))).toBe(expected);
	});

	test('restores hints only for recorded guesses without revealing the answer', async () => {
		vi.stubEnv('KANA_BANK_KEY', 'test');
		vi.stubEnv('KANA_PUZZLE_SEED', 'test');
		vi.stubEnv('KANA_AUTH_URL', 'https://auth.example.org');
		vi.stubEnv('KANA_BANK_URL', 'https://bank.example.org');
		const game = { id: 'round', authId: 'linked', pending: false, guesses: ['りょうきん', 'しょうだん'], answer: 'しょうでん' };
		const rounds = { findOneBy: async () => game, findOne: async () => game };
		const db = {
			getRepository: () => rounds,
			transaction: (fn: (manager: unknown) => Promise<unknown>) => fn(db),
		} as unknown as DataSource;
		const endpoint = new KanaEndpoint(db, { url: 'https://example.org' } as Config);
		await expect(endpoint.exec({ action: 'show', word: 'しょうでん' }, { id: 'test' } as MiLocalUser, null)).resolves.toMatchObject({
			answer: null, marks: ['×◎◎×◎', '◎◎◎×◎'], hints: ['↔....', '...↕.'],
		});
	});
});
