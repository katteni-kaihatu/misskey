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

describe('Recent public bubble challenge results', () => {
	let db: DataSource;
	const records: MiBubbleGameSession[] = [];

	beforeAll(async () => {
		db = await initTestDb(true);
		const alice = await signup({ username: 'historyalice' });
		const bob = await signup({ username: 'historybob' });
		const hidden = await signup({ username: 'historyhidden' });
		await db.getRepository(MiUser).update(hidden.id, { isSuspended: true });
		const base = Date.UTC(2026, 11, 1);
		const row = (userId: string, offset: number, data: Record<string, unknown>, active = false) => db.getRepository(MiBubbleGameSession).create({
			id: randomUUID(), userId, active,
			createdAt: new Date(base), updatedAt: new Date(base + offset * 1000),
			data: { phase: 'settled', gameMode: 'normal', stake: 100, snapshot: { earned: 999 },
				settlement: { amount: offset * 50 }, apiKey: 'private-fixture-bank-key', seed: 'private-fixture-seed',
				paymentId: 'private-fixture-payment', inputs: [{ operation: 'drop', x: 123 }], ...data },
		});
		for (let i = 0; i < 12; i++) records.push(row(i % 2 ? alice.id : bob.id, i, {}));
		records.push(row(alice.id, 30, { gameMode: 'yen' }));
		for (const phase of ['pending', 'playing', 'settling', 'refunding', 'refunded', 'expired']) {
			records.push(row(alice.id, 50, { phase }));
		}
		records.push(row(alice.id, 80, {}, true));
		records.push(row(hidden.id, 100, {}));
		await db.getRepository(MiBubbleGameSession).save(records);
	});

	afterAll(async () => { await db?.destroy(); });

	test('returns newest ten settled results across players for the selected style', async () => {
		const { status, body } = await api('bubble-game/challenge-history', { gameMode: 'normal' });
		expect(status).toBe(200);
		expect(body).toHaveLength(10);
		expect(body.map(value => value.id)).toEqual(records.slice(2, 12).reverse().map(value => value.id));
		expect(new Set(body.map(value => value.user.username))).toEqual(new Set(['historyalice', 'historybob']));
		expect(body[0]).toMatchObject({ stake: 100, earned: 550, net: 450 });
		expect(body.at(-1)).toMatchObject({ stake: 100, earned: 100, net: 0 });
	});

	test('whitelists public fields and does not change stored games', async () => {
		const before = await db.getRepository(MiBubbleGameSession).findOneByOrFail({ id: records[11].id });
		const { body } = await api('bubble-game/challenge-history', { gameMode: 'normal' });
		expect(Object.keys(body[0]).sort()).toEqual(['earned', 'id', 'net', 'stake', 'user']);
		const serialized = JSON.stringify(body);
		for (const secret of ['private-fixture-', 'apiKey', 'paymentId', 'snapshot', 'inputs']) expect(serialized).not.toContain(secret);
		expect(await db.getRepository(MiBubbleGameSession).findOneByOrFail({ id: records[11].id })).toEqual(before);
	});

	test('keeps styles separate and returns an empty list without matches', async () => {
		expect((await api('bubble-game/challenge-history', { gameMode: 'yen' })).body).toHaveLength(1);
		expect((await api('bubble-game/challenge-history', { gameMode: 'sweets' })).body).toEqual([]);
	});

	test('validates style before querying', async () => {
		const { status } = await api('bubble-game/challenge-history', { gameMode: 'invalid' as 'normal' });
		expect(status).toBe(400);
	});

	test('retains legacy earned values and losses without recalculating current rewards', async () => {
		await db.getRepository(MiBubbleGameSession).insert({
			id: randomUUID(), userId: records[0].userId, active: false,
			createdAt: new Date(), updatedAt: new Date(),
			data: { phase: 'settled', stake: 200, version: 3, snapshot: { earned: 12.5 } },
		});
		const { body } = await api('bubble-game/challenge-history', { gameMode: 'normal' });
		expect(body[0]).toMatchObject({ stake: 200, earned: 12.5, net: -187.5 });
	});
});
