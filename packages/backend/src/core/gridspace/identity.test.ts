/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { MiGridspaceLink } from '@/models/Gridspace.js';
import { GridspaceHistoryService } from './GridspaceHistoryService.js';

function fixture() {
	const link = { localUserId: 'grid-id', peerUserId: 'native-old-id', peerUsername: 'different-name' };
	const links = { findOneBy: vi.fn(async () => link) };
	const users = { findOneBy: vi.fn(async () => ({ id: 'grid-id', username: 'grid-name' })) };
	const service = Object.assign(Object.create(GridspaceHistoryService.prototype), {
		peer: { origin: 'https://grid.test', peerOrigin: 'https://old.test' },
		db: { getRepository: (entity: unknown) => entity === MiGridspaceLink ? links : users },
		verifyLink: vi.fn(async () => true),
	}) as GridspaceHistoryService;
	return { service, links, users };
}

describe('verified account identities', () => {
	test('returns native IDs in both login directions regardless of usernames', async () => {
		const f = fixture();
		const expected = { linked: true, available: true, identities: [
			{ origin: 'https://grid.test', userId: 'grid-id', username: 'grid-name' },
			{ origin: 'https://old.test', userId: 'native-old-id', username: 'different-name' },
		] };
		expect(await f.service.identity('https://grid.test', 'grid-id')).toEqual(expected);
		expect(await f.service.identity('https://old.test', 'native-old-id')).toEqual(expected);
		expect(f.links.findOneBy).toHaveBeenLastCalledWith({ peerUserId: 'native-old-id', peerOrigin: 'https://old.test', state: 'active' });
	});
	test('rejects foreign origins before looking up accounts', async () => {
		const f = fixture();
		expect((await f.service.identity('https://untrusted.test', 'grid-id')).linked).toBe(false);
		expect(f.links.findOneBy).not.toHaveBeenCalled();
	});
	test('does not expose identities for revoked links or an unavailable peer', async () => {
		const f = fixture();
		vi.mocked(f.service.verifyLink).mockResolvedValue(false);
		expect(await f.service.identity('https://grid.test', 'grid-id')).toEqual({ linked: false, available: true, identities: [] });
		vi.mocked(f.service.verifyLink).mockRejectedValue(new Error('offline'));
		expect(await f.service.identity('https://grid.test', 'grid-id')).toEqual({ linked: true, available: false, identities: [] });
	});
});
