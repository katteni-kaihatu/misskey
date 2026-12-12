/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { fetchVrchatSummary, getVrchatLink } from './vrchat.js';

const worldId = 'wrld_4cf554b4-430c-4f8f-b53e-1f294eed230b';
const worldUrl = `https://vrchat.com/home/world/${worldId}`;
const launch = `https://vrchat.com/home/launch?worldId=${worldId}&instanceId=`;
const instanceId = '80319~region(jp)';
const world = {
	id: worldId, name: 'World', releaseStatus: 'public', authorName: 'Creator', capacity: 50,
	visits: 100, favorites: 10, occupants: 0, imageUrl: 'https://api.vrchat.cloud/api/1/file/file_5bfcdfe1-3686-4729-b2a9-53c319384589/3/file',
};
const room = { worldId, instanceId, type: 'public', accessType: 'public', region: 'jp', world, userCount: 0, secureName: 'secret' };

describe('VRChat link previews', () => {
	test.each([worldUrl, worldUrl + '/info?ref=example', 'https://vrch.at/' + worldId, launch.split('&')[0]])('normalizes %s', input => {
		expect(getVrchatLink(input)).toEqual({ worldId });
	});

	test.each(['https://vrchat.com.example/i/abcde', 'https://user@vrch.at/example', 'http://vrchat.com/i/thing', worldUrl + '/extra', 'https://vrchat.com/home/world/invalid'])('rejects %s', input => {
		expect(getVrchatLink(input)).toBeNull();
	});

	test('returns only public world fields, without an anonymous occupant count', async () => {
		const summary = await fetchVrchatSummary({ worldId }, async () => world);
		expect(summary?.thumbnail).toBe(world.imageUrl);
		expect(summary?.vrchat).toEqual({ author: 'Creator', capacity: 50, visits: 100, favorites: 10 });
	});

	test.each([{ releaseStatus: 'private' }, { id: 'wrong' }, { name: '' }])('rejects invalid world %o', async change => {
		expect(await fetchVrchatSummary({ worldId }, async () => ({ ...world, ...change }))).toBeNull();
	});

	test('does not proxy arbitrary images', async () => {
		const summary = await fetchVrchatSummary({ worldId }, async () => ({ ...world, imageUrl: 'https://example.com/file.png' }));
		expect(summary?.thumbnail).toBeNull();
	});

	test.each(['https://vrch.at/bpqyz43r', 'https://vrchat.com/i/bpqyz43r'])('resolves %s without exposing the redirect or participants', async input => {
		const request = vi.fn(async (_url: string, redirect: boolean) => redirect ? launch + '80319~region%28jp%29' : room);
		const summary = await fetchVrchatSummary(getVrchatLink(input)!, request);
		expect(request).toHaveBeenCalledTimes(2);
		expect(request).toHaveBeenLastCalledWith(`https://api.vrchat.cloud/api/1/instances/${worldId}:${instanceId}`, false);
		expect(summary?.vrchat.instance).toEqual({ number: '80319', region: 'JP', group: false, ageGate: false });
		expect(JSON.stringify(summary)).not.toMatch(/secret|userCount|bpqyz43r/);
	});

	test('does not follow arbitrary redirects', async () => {
		const request = vi.fn(async () => 'https://example.com/' + worldId);
		expect(await fetchVrchatSummary({ shortName: 'example' }, request)).toBeNull();
		expect(request).toHaveBeenCalledTimes(1);
	});

	test('only queries the public world for private invite links', async () => {
		const link = getVrchatLink(launch + '99~hidden(usr_example)~nonce(secret)');
		const request = vi.fn(async () => world);
		expect((await fetchVrchatSummary(link!, request))?.vrchat.instance).toBeUndefined();
		expect(request).toHaveBeenCalledExactlyOnceWith('https://api.vrchat.cloud/api/1/worlds/' + worldId, false);
	});

	test('checks the returned access type and falls back to independent world data', async () => {
		const request = vi.fn().mockResolvedValueOnce({ ...room, accessType: 'private' }).mockResolvedValueOnce(world);
		const summary = await fetchVrchatSummary({ worldId, instanceId }, request);
		expect(summary?.vrchat.instance).toBeUndefined();
		expect(summary?.title).toBe('World');
		expect(request).toHaveBeenCalledTimes(2);
	});

	test('shows public group restrictions', async () => {
		const id = '10137~group(grp_766cb5dd-0c2d-43fa-a7a9-1a9df4c1059b)~groupAccessType(public)~ageGate~region(use)';
		const summary = await fetchVrchatSummary(getVrchatLink(launch + id)!, async () => ({
			...room, type: 'group', accessType: 'groupPublic', instanceId: id, ageGate: true,
		}));
		expect(summary?.vrchat.instance).toMatchObject({ number: '10137', group: true, ageGate: true });
	});
});
