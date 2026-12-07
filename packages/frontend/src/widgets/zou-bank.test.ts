/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { describe, expect, test, vi } from 'vitest';
import { loadZouAccount } from './zou-bank.js';

describe('Zou bank account identity', () => {
	test('keeps the origin with the local ID and supports users without Resonite', async () => {
		const request = vi.fn()
			.mockResolvedValueOnce(Response.json({ success: true, data: { id: 'auth-1', resoniteUserId: null } }))
			.mockResolvedValueOnce(Response.json({ id: 'wallet-1', balance: '42' }))
			.mockResolvedValueOnce(Response.json({ furos: [], currentReward: 20 }));
		const account = await loadZouAccount('https://misskey.grid-space.io', 'same-local-id', request);
		expect(request.mock.calls[0][0]).toContain('misskeyHost=https%3A%2F%2Fmisskey.grid-space.io');
		expect(request.mock.calls[1][0]).toBe('https://zoubank.resonite.love/api/user/auth/auth-1');
		expect(account.rewardId).toBe('wallet-1');
		expect(account.wallet?.balance).toBe('42');
	});
	test('retains an existing Resonite wallet while the owner binding is migrated', async () => {
		const request = vi.fn()
			.mockResolvedValueOnce(Response.json({ success: true, data: { id: 'auth-1', resoniteUserId: 'U-old' } }))
			.mockResolvedValueOnce(new Response(null, { status: 404 }))
			.mockResolvedValueOnce(Response.json({ id: 'old-wallet', balance: '900' }))
			.mockResolvedValueOnce(Response.json({ furos: [], currentReward: 20 }));
		const account = await loadZouAccount('https://misskey.resonite.love', 'local-id', request);
		expect(account.wallet?.id).toBe('old-wallet');
		expect(account.rewardId).toBe('U-old');
	});
	test('does not invent a wallet for an Auth account that has not opened one', async () => {
		const request = vi.fn()
			.mockResolvedValueOnce(Response.json({ success: true, data: { id: 'auth-1', resoniteUserId: null } }))
			.mockResolvedValueOnce(new Response(null, { status: 404 }));
		expect((await loadZouAccount('https://misskey.grid-space.io', 'local-id', request)).wallet).toBeNull();
		expect(request).toHaveBeenCalledTimes(2);
	});

	test('keeps the balance available if the reward service is down', async () => {
		const request = vi.fn()
			.mockResolvedValueOnce(Response.json({ success: true, data: { id: 'auth-1', resoniteUserId: null } }))
			.mockResolvedValueOnce(Response.json({ id: 'wallet-1', balance: '42' }))
			.mockRejectedValueOnce(new Error('unavailable'));
		const account = await loadZouAccount('https://misskey.grid-space.io', 'local-id', request);
		expect(account.wallet?.balance).toBe('42');
		expect(account.furo).toBeNull();
	});

	test('normalizes bath records rather than relying on relation order', async () => {
		const request = vi.fn()
			.mockResolvedValueOnce(Response.json({ success: true, data: { id: 'auth-1', resoniteUserId: null } }))
			.mockResolvedValueOnce(Response.json({ id: 'wallet-1', balance: '42' }))
			.mockResolvedValueOnce(Response.json({ furos: [{ time: '2026-12-01T00:00:00Z' }, { time: '2026-12-08T00:00:00Z' }], currentReward: 20 }));
		const account = await loadZouAccount('https://misskey.grid-space.io', 'local-id', request);
		expect(account.furo?.furos[0].time).toBe('2026-12-08T00:00:00Z');
	});
});
