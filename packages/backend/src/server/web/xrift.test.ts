/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { describe, expect, test, vi } from 'vitest';
import { fetchXriftSummary, getXriftResource } from './xrift.js';

const id = '4b84ca2a-06cc-4351-a2df-adc904eec8e4';
const ownerId = '04aa9951-7d54-4569-ac33-e09f46dbbe3b';
const instanceId = '89c12f72-5e70-4da9-b029-eb9f725bf492';
const worldUrl = `https://app.xrift.net/world/${id}`;
const world = { id, name: 'School world', description: 'An afternoon at school.', isPublic: true, status: 'ACTIVE', ownerId, thumbnailUrl: `https://assets.xrift.net/worlds/${id}/thumbnail.jpg` };
const apiKey = 'xrift_sk_test';
const itemUrl = `https://app.xrift.net/marketplace/${id}`;
const item = { ...world, acquireCount: 15, owner: { displayName: 'Item creator' }, sceneUrl: 'https://untrusted.example/remoteEntry.js' };
const linkedRoom = { id: instanceId, worldId: id, isPublic: true, name: 'Public event room', kind: 'EVENT', eventId: id, currentUsers: 27, world: { ...world, isPublic: false } };
const linkedEvent = { id, worldId: id, title: 'Music event', thumbnailUrl: `https://assets.xrift.net/events/${id}.png` };

function fixture(overrides: Record<string, unknown> = {}) {
	const routes: Record<string, unknown> = {
		[`/worlds/${id}`]: { data: world },
		[`/worlds/${id}/stats`]: { data: { worldId: id, totalVisits: 12345, visitsLast7Days: 234 } },
		[`/worlds/${id}/instances?limit=1`]: { data: [], pagination: { total: 2 } },
		[`/users/${ownerId}`]: { data: { id: ownerId, displayName: 'World creator', userIconUrl: 'https://assets.xrift.net/avatar.png', createdAt: '2026-01-01T00:00:00.000Z' } },
		[`/users/${ownerId}/worlds?limit=50`]: { data: [world, { ...world, isPublic: false }], pagination: { total: 12 } },
		[`/instances/${instanceId}`]: { data: { id: instanceId, worldId: id, currentUsers: 8, maxCapacity: 20, participants: [{ id: ownerId, userIconUrl: 'https://assets.xrift.net/avatar.png' }, { id, userIconUrl: 'https://evil.example/avatar.png' }], createdAt: '2026-11-17T00:00:00.000Z' } },
		[`/worlds/${id}/instances?limit=50&offset=0`]: { data: [{ id: instanceId, worldId: id }], pagination: { total: 1 } },
		...overrides,
	};
	return vi.fn(async (url: string) => {
		const value = routes[url.replace('https://api.xrift.net/api/public/v1', '')];
		if (value instanceof Error) throw value;
		return value;
	});
}

describe('XRift URL summaries', () => {
	test('uses the public event thumbnail and link for an event instance without exposing its private venue', async () => {
		const get = fixture({ [`/instances/${instanceId}`]: { data: linkedRoom }, [`/events/${id}`]: { data: linkedEvent } });
		const summary = await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, get);
		expect(summary).toMatchObject({ title: linkedRoom.name, description: null, thumbnail: linkedEvent.thumbnailUrl, xrift: { type: 'instance', state: 'available', currentUsers: 27, eventUrl: `https://app.xrift.net/events/${id}` } });
		expect(summary?.xrift.worldUrl).toBeUndefined();
		expect(get).toHaveBeenCalledTimes(2);
	});
	test.each([403, 404, 429])('a linked event HTTP %i keeps the public room usable', async statusCode => {
		const get = fixture({ [`/instances/${instanceId}`]: { data: linkedRoom }, [`/events/${id}`]: Object.assign(new Error('Provider failure'), { statusCode }) });
		const summary = await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, get);
		expect(summary).toMatchObject({ title: linkedRoom.name, thumbnail: null, xrift: { state: 'available' } });
		expect(summary?.xrift.eventUrl).toBeUndefined();
	});
	test.each([{ id: ownerId }, { worldId: ownerId }, { isPublic: false }])('does not attach an inaccessible or mismatched event %j', async override => {
		const get = fixture({ [`/instances/${instanceId}`]: { data: linkedRoom }, [`/events/${id}`]: { data: { ...linkedEvent, ...override } } });
		const summary = await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, get);
		expect(summary?.thumbnail).toBeNull();
		expect(summary?.xrift.eventUrl).toBeUndefined();
	});
	test('recognizes a linked recurring event returned as an occurrence', async () => {
		const get = fixture({ [`/instances/${instanceId}`]: { data: linkedRoom }, [`/events/${id}`]: { data: { ...linkedEvent, id: `${id}::2026-12-01T13:30:00Z`, seriesId: id } } });
		expect((await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, get))?.xrift.eventUrl).toBe(`https://app.xrift.net/events/${id}`);
	});
	test('a public room can use a private world without exposing the world metadata', async () => {
		const get = fixture({ [`/instances/${instanceId}`]: { data: {
			id: instanceId, worldId: id, isPublic: true, name: 'Public event room', currentUsers: 27,
			world: { ...world, isPublic: false, name: 'Private world', description: 'Private description' },
		} } });
		const summary = await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, get);
		expect(summary).toMatchObject({ title: 'Public event room', description: null, thumbnail: null, xrift: { state: 'available', currentUsers: 27 } });
		expect(summary?.xrift.worldUrl).toBeUndefined();
		expect(get).toHaveBeenCalledTimes(1);
	});
	test('a public room survives an unavailable public-world endpoint', async () => {
		const get = fixture({
			[`/instances/${instanceId}`]: { data: { id: instanceId, worldId: id, isPublic: true, name: 'Open room' } },
			[`/worlds/${id}`]: Object.assign(new Error('World not found'), { statusCode: 404 }),
		});
		expect(await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, get)).toMatchObject({ title: 'Open room', xrift: { state: 'available' } });
		expect(get).toHaveBeenCalledTimes(2);
	});
	test('an explicitly private room stays hidden even if a stale public list contains it', async () => {
		const get = fixture({ [`/instances/${instanceId}`]: { data: { id: instanceId, worldId: id, isPublic: false, name: 'Private room', world } } });
		expect(await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, get)).toMatchObject({ title: null, xrift: { state: 'unavailable' } });
		expect(get).toHaveBeenCalledTimes(1);
	});
	test('maps a public event independently of its private venue', async () => {
		const get = fixture({ [`/events/${id}`]: { data: {
			id, title: 'Music night', description: 'Welcome', status: 'live', currentUsers: 27,
			startAt: '2026-12-01T13:30:00Z', endAt: '2026-12-01T15:00:00Z',
			thumbnailUrl: `https://assets.xrift.net/events/${id}.png`, owner: { displayName: 'Event host' },
			world: { ...world, isPublic: false, name: 'Private venue' },
		} } });
		const summary = await fetchXriftSummary(`https://app.xrift.net/events/${id}?share=1`, apiKey, get);
		expect(summary).toMatchObject({ title: 'Music night', description: 'Welcome', xrift: { type: 'event', state: 'available', creator: 'Event host', eventStatus: 'live', currentUsers: 27, startAt: '2026-12-01T13:30:00.000Z', endAt: '2026-12-01T15:00:00.000Z' } });
		expect(summary?.xrift.worldUrl).toBeUndefined();
		expect(JSON.stringify(summary)).not.toContain('Private venue');
		expect(get).toHaveBeenCalledExactlyOnceWith(`https://api.xrift.net/api/public/v1/events/${id}`, { Authorization: `Bearer ${apiKey}` });
	});
	test.each(['upcoming', 'ended', 'cancelled'])('an event with status %s omits stale attendance', async status => {
		const get = fixture({ [`/events/${id}`]: { data: { id, title: 'Event', status, currentUsers: 27 } } });
		const summary = await fetchXriftSummary(`https://app.xrift.net/events/${id}`, apiKey, get);
		expect(summary?.xrift.eventStatus).toBe(status);
		expect(summary?.xrift.currentUsers).toBeUndefined();
	});
	test('accepts a recurring occurrence returned for its series and omits malformed optional event fields', async () => {
		const get = fixture({ [`/events/${id}`]: { data: { id: `${id}::2026-12-01T13:30:00.000Z`, seriesId: id, title: 'Recurring event', startAt: 'bad date', thumbnailUrl: 'https://untrusted.example/photo', status: 'other' } } });
		const summary = await fetchXriftSummary(`https://app.xrift.net/events/${id}`, apiKey, get);
		expect(summary).toMatchObject({ title: 'Recurring event', thumbnail: null, xrift: { type: 'event', state: 'available' } });
		expect(summary?.xrift.startAt).toBeUndefined();
		expect(summary?.xrift.eventStatus).toBeUndefined();
	});
	test.each([404, 403, 429])('event HTTP %i does not expose provider details', async statusCode => {
		const get = fixture({ [`/events/${id}`]: Object.assign(new Error('xrift_sk_secret'), { statusCode }) });
		const summary = await fetchXriftSummary(`https://app.xrift.net/events/${id}`, apiKey, get);
		expect(summary?.xrift.state).toBe(statusCode === 404 ? 'unavailable' : 'error');
		expect(JSON.stringify(summary)).not.toContain('xrift_sk_secret');
	});
	test('maps documented world, creator, statistics and instance count without an iframe', async () => {
		const get = fixture();
		const summary = await fetchXriftSummary(`${worldUrl}/?source=share#world`, apiKey, get);
		expect(summary).toMatchObject({ url: worldUrl, title: world.name, thumbnail: world.thumbnailUrl, xrift: { type: 'world', state: 'available', creator: 'World creator', totalVisits: 12345, visitsLast7Days: 234, publicInstances: 2 }, player: { url: null } });
		expect(get).toHaveBeenCalledTimes(4);
		for (const [url, headers] of get.mock.calls as unknown as [string, object][]) {
			expect(url).toMatch(/^https:\/\/api\.xrift\.net\/api\/public\/v1\//);
			expect(headers).toEqual({ Authorization: `Bearer ${apiKey}` });
		}
	});
	test('maps a public marketplace item without downloading or exposing its executable scene', async () => {
		const get = fixture({ [`/marketplace/items/${id}`]: { data: item } });
		const summary = await fetchXriftSummary(`${itemUrl}/?share=1#item`, apiKey, get);
		expect(summary).toMatchObject({ url: itemUrl, title: item.name, description: item.description, thumbnail: item.thumbnailUrl, xrift: { type: 'item', state: 'available', creator: 'Item creator', acquireCount: 15 }, player: { url: null } });
		expect(get).toHaveBeenCalledExactlyOnceWith(`https://api.xrift.net/api/public/v1/marketplace/items/${id}`, { Authorization: `Bearer ${apiKey}` });
		expect(JSON.stringify(summary)).not.toContain('remoteEntry');
	});
	test.each([
		{ ...item, isPublic: false }, { ...item, status: 'PENDING' },
		{ ...item, status: undefined }, { ...item, isPublic: undefined },
	])('does not expose non-public or unreviewed marketplace items', async data => {
		const summary = await fetchXriftSummary(itemUrl, apiKey, fixture({ [`/marketplace/items/${id}`]: { data } }));
		expect(summary).toMatchObject({ title: null, thumbnail: null, xrift: { type: 'item', state: 'unavailable' } });
	});
	test.each([404, 403, 429, 500])('returns a safe item state for HTTP %i', async statusCode => {
		const summary = await fetchXriftSummary(itemUrl, apiKey, fixture({ [`/marketplace/items/${id}`]: Object.assign(new Error('xrift_sk_secret'), { statusCode }) }));
		expect(summary?.xrift.state).toBe(statusCode === 404 ? 'unavailable' : 'error');
		expect(JSON.stringify(summary)).not.toContain('xrift_sk_secret');
	});
	test('omits invalid optional item data', async () => {
		const summary = await fetchXriftSummary(itemUrl, apiKey, fixture({ [`/marketplace/items/${id}`]: { data: { ...item, acquireCount: -1, thumbnailUrl: 'https://other.example/image.png', description: null, owner: null } } }));
		expect(summary).toMatchObject({ title: item.name, description: null, thumbnail: null, xrift: { creator: null } });
		expect(summary?.xrift.acquireCount).toBeUndefined();
	});
	test('joins an instance to its public world', async () => {
		const summary = await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, fixture());
		expect(summary).toMatchObject({ title: world.name, xrift: { type: 'instance', state: 'available', worldUrl, currentUsers: 8, maxCapacity: 20, participantAvatars: ['https://assets.xrift.net/avatar.png', null], createdAt: '2026-11-17T00:00:00.000Z' } });
		expect(JSON.stringify(summary)).not.toContain('evil.example');
	});
	test('omits invalid instance counts and keeps zero participants', async () => {
		const instance = { id: instanceId, worldId: id, currentUsers: 0, maxCapacity: -1, participants: [], createdAt: '2026-11-17T00:00:00.000Z' };
		const summary = await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, fixture({ [`/instances/${instanceId}`]: { data: instance } }));
		expect(summary?.xrift.currentUsers).toBe(0);
		expect(summary?.xrift.maxCapacity).toBeUndefined();
		expect(summary?.xrift.participantAvatars).toEqual([]);
	});
	test('returns a profile and its public worlds', async () => {
		const summary = await fetchXriftSummary(`https://app.xrift.net/user/${ownerId}`, apiKey, fixture());
		expect(summary).toMatchObject({ title: 'World creator', thumbnail: 'https://assets.xrift.net/avatar.png', xrift: { type: 'user', totalWorlds: 12, worlds: [{ url: worldUrl, title: world.name }] } });
		expect(summary?.xrift.worlds).toHaveLength(1);
	});
	test('does not expose a room absent from the public instance list', async () => {
		const summary = await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, fixture({ [`/worlds/${id}/instances?limit=50&offset=0`]: { data: [], pagination: { total: 0 } } }));
		expect(summary).toMatchObject({ title: null, thumbnail: null, xrift: { state: 'unavailable' } });
		expect(summary?.xrift.createdAt).toBeUndefined();
		expect(summary?.xrift.currentUsers).toBeUndefined();
	});
	test('returns more than three public worlds, capped at the API page size', async () => {
		const worlds = Array.from({ length: 51 }, (_, i) => ({ ...world, id: `4b84ca2a-06cc-4351-a2df-${i.toString(16).padStart(12, '0')}`, name: `World ${i}` }));
		const summary = await fetchXriftSummary(`https://app.xrift.net/user/${ownerId}`, apiKey, fixture({ [`/users/${ownerId}/worlds?limit=50`]: { data: worlds, pagination: { total: 51 } } }));
		expect(summary?.xrift.totalWorlds).toBe(51);
		expect(summary?.xrift.worlds).toHaveLength(50);
		expect(summary?.xrift.worlds?.at(-1)?.title).toBe('World 49');
	});
	test.each([
		'https://example.com/world/' + id, 'https://app.xrift.net.evil.example/world/' + id,
		'https://app.xrift.net@evil.example/world/' + id, 'https://user:password@app.xrift.net/world/' + id,
		'https://app.xrift.net:444/world/' + id, 'http://app.xrift.net/world/' + id,
		'https://app.xrift.net/marketplace/items/' + id, itemUrl + '/extra',
		'https://app.xrift.net/world/not-a-uuid', worldUrl + '/extra', 'https://app.xrift.net/worlds', 'invalid',
	])('does not request XRift data for %s', async url => {
		const get = fixture();
		expect(await fetchXriftSummary(url, apiKey, get)).toBeNull();
		expect(get).not.toHaveBeenCalled();
	});
	test('normalizes UUIDs and discards tracking parameters', () => {
		expect(getXriftResource(`${worldUrl.toUpperCase().replace('/WORLD/', '/world/')}?key=tracking#x`)).toEqual({ type: 'world', id, url: worldUrl });
	});
	test.each([{ ...world, isPublic: false }, { ...world, status: 'DELETED' }])('does not expose unavailable world metadata', async value => {
		const get = fixture({ [`/worlds/${id}`]: { data: value } });
		const summary = await fetchXriftSummary(worldUrl, apiKey, get);
		expect(summary).toMatchObject({ title: null, thumbnail: null, xrift: { state: 'unavailable' } });
		expect(get).toHaveBeenCalledTimes(1);
	});
	test.each([null, {}, { ...world, id: 'another-world' }, { ...world, name: ' ' }])('returns a safe state for malformed world data', async value => {
		const summary = await fetchXriftSummary(worldUrl, apiKey, fixture({ [`/worlds/${id}`]: { data: value } }));
		expect(summary?.xrift.state).not.toBe('available');
		expect(summary?.title).toBeNull();
	});
	test.each(['javascript:alert(1)', 'http://assets.xrift.net/image.png', 'https://evil.example/image.png', 'https://user:pass@assets.xrift.net/a', 'invalid'])('omits unsupported image %s', async thumbnailUrl => {
		const summary = await fetchXriftSummary(worldUrl, apiKey, fixture({ [`/worlds/${id}`]: { data: { ...world, thumbnailUrl } } }));
		expect(summary?.thumbnail).toBeNull();
	});
	test('keeps base world data when extra scopes are unavailable; missing counts are not zero', async () => {
		const forbidden = Object.assign(new Error('Forbidden'), { statusCode: 403 });
		const summary = await fetchXriftSummary(worldUrl, apiKey, fixture({ [`/users/${ownerId}`]: forbidden, [`/worlds/${id}/instances?limit=1`]: forbidden, [`/worlds/${id}/stats`]: { data: { worldId: id, totalVisits: -1, visitsLast7Days: '234' } } }));
		expect(summary).toMatchObject({ title: world.name, xrift: { state: 'available', creator: null } });
		expect(summary?.xrift.publicInstances).toBeUndefined();
		expect(summary?.xrift.totalVisits).toBeUndefined();
		expect(summary?.xrift.visitsLast7Days).toBeUndefined();
	});
	test.each([404, 403, 429, 500])('handles HTTP %i without exposing upstream messages', async statusCode => {
		const error = Object.assign(new Error('Secret: xrift_sk_test'), { statusCode });
		const summary = await fetchXriftSummary(`https://app.xrift.net/instance/${instanceId}`, apiKey, fixture({ [`/instances/${instanceId}`]: error }));
		expect(summary?.xrift.state).toBe(statusCode === 404 ? 'unavailable' : 'error');
		expect(JSON.stringify(summary)).not.toContain('Secret');
	});
	test('does not access the API without a configured key', async () => {
		const get = fixture();
		expect(await fetchXriftSummary(worldUrl, null, get)).toBeNull();
		expect(get).not.toHaveBeenCalled();
	});
});
