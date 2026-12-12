/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { DataSource } from 'typeorm';
import { MiBubbleGameSession } from '@/models/BubbleGameSession.js';
import { MiUser } from '@/models/User.js';
import { api, initTestDb, signup } from '../utils.js';

describe('Recent public flight challenge results', () => {
	let db: DataSource;
	const flights: MiBubbleGameSession[] = [];
	let bubbleId: string;

	beforeAll(async () => {
		db = await initTestDb(true);
		const alice = await signup({ username: 'flightalice' });
		const hidden = await signup({ username: 'flighthidden' });
		await db.getRepository(MiUser).update(hidden.id, { isSuspended: true });
		const base = Date.UTC(2026, 11, 12);
		const row = (userId: string, offset: number, data: Record<string, unknown>, active = false) => db.getRepository(MiBubbleGameSession).create({
			id: randomUUID(), userId, active,
			createdAt: new Date(base), updatedAt: new Date(base + offset * 1000),
			data: { phase: 'settled', stake: 200, flight: { level: 1, unit: 10, rewardLimit: 1000, score: offset },
				settlement: { refund: false, amount: offset * 10 }, apiKey: 'private-fixture-bank-key',
				paymentId: 'private-fixture-payment', ...data },
		});
		for (let i = 1; i <= 12; i++) flights.push(row(alice.id, i, i === 3 ? { flight: { score: i } } : {}));
		const others = [
			row(alice.id, 50, { phase: 'refunded' }),
			row(alice.id, 60, { phase: 'playing' }, true),
			row(hidden.id, 70, {}),
			row(alice.id, 80, { flight: undefined, gameMode: 'normal', settlement: { refund: false, amount: 300 } }),
		];
		bubbleId = others[3].id;
		await db.getRepository(MiBubbleGameSession).save([...flights, ...others]);
	});

	afterAll(async () => { await db?.destroy(); });

	test('returns the newest ten settled flights with their pass counts', async () => {
		const { status, body } = await api('flight-game/challenge-history', {});
		expect(status).toBe(200);
		expect(body.map(value => value.id)).toEqual(flights.slice(2).reverse().map(value => value.id));
		expect(body[0]).toMatchObject({ score: 12, stake: 200, earned: 120, net: -80, level: 1 });
		expect(body[0].user.username).toBe('flightalice');
	});

	test('whitelists public fields', async () => {
		const { body } = await api('flight-game/challenge-history', {});
		expect(Object.keys(body[0]).sort()).toEqual(['earned', 'id', 'level', 'net', 'score', 'stake', 'user']);
		const serialized = JSON.stringify(body);
		for (const secret of ['private-fixture-', 'apiKey', 'paymentId', 'rewardLimit']) expect(serialized).not.toContain(secret);
	});

	test('keeps old results without guessing a missing difficulty from their fee', async () => {
		const { body } = await api('flight-game/challenge-history', {});
		expect(body.find(value => value.id === flights[2].id)).toMatchObject({ stake: 200, score: 3, level: null });
	});

	test('flight and bubble results stay in their own lists', async () => {
		const flight = await api('flight-game/challenge-history', {});
		expect(flight.body.map(value => value.id)).not.toContain(bubbleId);
		const bubble = await api('bubble-game/challenge-history', { gameMode: 'normal' });
		expect(bubble.body.map(value => value.id)).toEqual([bubbleId]);
	});
});
