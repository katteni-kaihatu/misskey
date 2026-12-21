/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { UrlPreviewService } from '@/server/web/UrlPreviewService.js';

vi.mock('@/core/HttpRequestService.js', () => ({ HttpRequestService: class {} }));
vi.mock('@/core/UtilityService.js', () => ({ UtilityService: class {} }));
vi.mock('@/core/LoggerService.js', () => ({ LoggerService: class {} }));
vi.mock('@/models/Meta.js', () => ({ MiMeta: class {} }));
vi.mock('@misskey-dev/summaly', () => ({ summaly: vi.fn() }));

const worldUrl = 'https://app.xrift.net/world/4b84ca2a-06cc-4351-a2df-adc904eec8e4';
const summary = { url: worldUrl, title: 'Generic XRift', icon: null, thumbnail: null, player: { url: null } };
const services: UrlPreviewService[] = [];

afterEach(() => {
	for (const service of services.splice(0)) service.dispose();
	vi.unstubAllGlobals();
});

function setup(apiKey: string | null = 'xrift_sk_test') {
	vi.stubGlobal('_SUMMALY_VERSION_', 'test');
	const meta = {
		xriftApiKey: apiKey,
		urlPreviewEnabled: true,
		urlPreviewSummaryProxyUrl: 'https://summary.example',
		urlPreviewSensitiveList: [],
		urlPreviewTimeout: 10000,
		urlPreviewMaximumContentLength: 10 * 1024 * 1024,
	};
	const getJson = vi.fn(async (url: string) => url.startsWith('https://api.xrift.net/') ? {
		data: { id: worldUrl.split('/').at(-1), name: 'School', isPublic: true, thumbnailUrl: 'https://assets.xrift.net/world.jpg' },
	} : { ...summary, player: { url: null } });
	const logger = { info: vi.fn(), succ: vi.fn(), warn: vi.fn() };
	const send = vi.fn(async (url: string, _options?: unknown) => ({ ok: true, status: 200, headers: new Headers(), text: async () => '', json: async (): Promise<unknown> => getJson(url) }));
	const service = new UrlPreviewService({ url: 'https://grid.example', mediaProxy: 'https://media.example' } as never, meta as never,
		{ getJson, send } as never, { isKeyWordIncluded: vi.fn(() => false) } as never, { getLogger: () => logger } as never);
	services.push(service);
	const reply = { header: vi.fn(), code: vi.fn() };
	const request = { query: { url: worldUrl } };
	return { service, meta, getJson, send, logger, request, reply, load: () => service.handle(request as never, reply as never) };
}

describe('X post preview handling', () => {
	const url = 'https://x.com/threejs/status/123';
	const video = 'https://video.twimg.com/movie.mp4';

	test('shares requests and keeps playback on demand', async () => {
		const { service, meta, load, send, request, reply } = setup();
		meta.urlPreviewSummaryProxyUrl = '';
		request.query.url = url + '?s=20';
		send.mockResolvedValueOnce({
			ok: true, status: 200, headers: new Headers(), text: async () => '',
			json: async () => ({ code: 200, status: {
				id: '123', author: { screen_name: 'threejs' }, possibly_sensitive: false,
				media: { all: [{ type: 'video', url: video, thumbnail_url: 'https://pbs.twimg.com/poster.jpg' }] },
			} }),
		});
		const [first, second] = await Promise.all([load(), load()]);
		expect(first).toEqual(second);
		expect(first).toMatchObject({ xPost: { media: [{
			image: expect.stringContaining('https://media.example/preview.webp?'),
			video: '/url?url=' + encodeURIComponent(url) + '&xVideo=0',
		}] } });
		const redirect = vi.fn();
		await service.handle({ query: { url, xVideo: '0' } } as never, { ...reply, redirect } as never);
		expect(redirect).toHaveBeenCalledWith(video);
		expect(reply.header).toHaveBeenCalledWith('Referrer-Policy', 'no-referrer');
		expect(send).toHaveBeenCalledTimes(1);
		expect(send.mock.calls[0][0]).toBe('https://api.fxtwitter.com/2/status/123');
	});

	test('caches API failures briefly and never redirects arbitrary URLs', async () => {
		const { service, meta, load, send, request, reply } = setup();
		meta.urlPreviewSummaryProxyUrl = '';
		request.query.url = url;
		send.mockRejectedValueOnce(new Error('unavailable'));
		await load();
		await load();
		expect(send).toHaveBeenCalledTimes(1);
		expect(reply.header).toHaveBeenCalledWith('Cache-Control', 'max-age=60');
		await service.handle({ query: { url, xVideo: 'https://example.org/' } } as never, reply as never);
		expect(reply.code).toHaveBeenCalledWith(400);
	});
});

describe('XRift preview handling', () => {
	test('uses the official API before the summary proxy, proxies images, and caches results', async () => {
		const { load, getJson, send, reply } = setup();
		const first = await load();
		expect(first).toMatchObject({ title: 'School', xrift: { creator: null }, thumbnail: expect.stringContaining('https://media.example/preview.webp?') });
		expect(new URL((first as { thumbnail: string }).thumbnail).searchParams.get('preview')).toBe('1');
		expect(JSON.stringify(first)).not.toContain('xrift_sk_test');
		expect(await load()).toEqual(first);
		expect(getJson).toHaveBeenCalledTimes(3);
		expect(reply.header).toHaveBeenCalledWith('Cache-Control', 'max-age=300');
		expect(send.mock.calls.every(([, options]) => (options as { redirect?: string }).redirect === 'error')).toBe(true);
	});

	test('keeps ordinary OGP without an API key', async () => {
		const { load, getJson } = setup(null);
		expect(await load()).toMatchObject({ title: 'Generic XRift' });
		expect(getJson).toHaveBeenCalledTimes(1);
		expect(getJson.mock.calls[0][0]).toMatch(/^https:\/\/summary\.example/);
	});

	test('returns an error card on API failure and does not log upstream secrets', async () => {
		const { load, getJson, logger } = setup();
		getJson.mockRejectedValueOnce(new Error('upstream failure xrift_sk_test'));
		expect(await load()).toMatchObject({ xrift: { state: 'error' } });
		expect(await load()).toMatchObject({ xrift: { state: 'error' } });
		expect(getJson).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('xrift_sk_test');
	});

	test('key removal bypasses cached world details immediately', async () => {
		const { load, meta, getJson } = setup();
		await load();
		meta.xriftApiKey = null;
		expect(await load()).toMatchObject({ title: 'Generic XRift' });
		expect(getJson).toHaveBeenCalledTimes(4);
	});

	test('coalesces simultaneous requests and canonicalizes tracking parameters and language', async () => {
		const { service, getJson, reply } = setup();
		const requests = [worldUrl, `${worldUrl}/?source=share#world`, worldUrl.toUpperCase().replace('HTTPS://APP.XRIFT.NET/WORLD/', 'https://app.xrift.net/world/')];
		const results = await Promise.all(requests.map((url, i) => service.handle({ query: { url, lang: i ? 'en' : 'ja' } } as never, reply as never)));
		expect(results.every(result => (result as { title: string }).title === 'School')).toBe(true);
		expect(getJson).toHaveBeenCalledTimes(3);
	});

	test('disabled URL previews never access XRift', async () => {
		const { load, meta, getJson, reply } = setup();
		meta.urlPreviewEnabled = false;
		await load();
		expect(reply.code).toHaveBeenCalledWith(403);
		expect(getJson).not.toHaveBeenCalled();
	});
	test('honors a shared rate-limit reset across different resources', async () => {
		const { load, send, service, reply } = setup();
		send.mockResolvedValueOnce({ ok: false, status: 429, headers: new Headers({ 'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + 600) }), text: async () => '', json: async () => ({ data: {} }) });
		expect(await load()).toMatchObject({ xrift: { state: 'error' } });
		const result = await service.handle({ query: { url: worldUrl.replace('/world/', '/user/') } } as never, reply as never);
		expect(result).toMatchObject({ xrift: { state: 'error' } });
		expect(send).toHaveBeenCalledTimes(1);
	});
});

describe('ぽりとーふ preview handling', () => {
	const item = 'https://polytofu.com/items/item123';
	const user = 'https://polytofu.com/users/example_user';
	const image = 'https://img.polytofu.com/items/item123/w320.webp';
	const avatar = 'https://img.polytofu.com/users/example_user/w256.webp';

	test('returns item metadata, proxies the author avatar, and shares the cache with the JSON URL', async () => {
		const { service, getJson, send, reply } = setup();
		const json = vi.fn(async () => ({
			$schema: 'https://polytofu.com/schemas/v1/item.json',
			schemaVersion: 1,
			name: 'Desktop tool',
			description: '# Desktop tool\n\nA chat tool',
			images: [{ resized: image }],
			category: { name: 'Tool' },
			license: { name: 'MIT License' },
			author: { name: 'Example', username: 'example_user', url: `${user}.json`, avatarUrl: avatar },
		}));
		send.mockResolvedValueOnce({ ok: true, status: 200, headers: new Headers(), text: async () => '', json });

		const preview = await service.handle({ query: { url: `${item}/?share=1#example` } } as never, reply as never);
		expect(preview).toMatchObject({
			url: item, title: 'Desktop tool', description: 'A chat tool', sitename: 'ポリとーふ', player: { url: null },
			polytofuItem: {
				category: 'Tool',
				license: 'MIT License',
				author: { url: user, name: 'Example', username: 'example_user' },
			},
		});
		expect(new URL((preview as { thumbnail: string }).thumbnail).searchParams.get('url')).toBe(image);
		expect(new URL((preview as { polytofuItem: { author: { avatar: string } } }).polytofuItem.author.avatar).searchParams.get('url')).toBe(avatar);
		expect(await service.handle({ query: { url: `${item}.json` } } as never, reply as never)).toEqual(preview);
		expect(send).toHaveBeenCalledExactlyOnceWith(`${item}.json`, expect.objectContaining({ redirect: 'error' }));
		expect(getJson).not.toHaveBeenCalled();
	});

	test('returns the handle, proxied avatar, and up to five public items from the profile JSON', async () => {
		const { service, send, reply } = setup();
		const publicItems = Array.from({ length: 6 }, (_, i) => ({ name: `Tool ${i}`, url: `${item}${i}`, image: { resized: image } }));
		const json = vi.fn(async () => ({
			$schema: 'https://polytofu.com/schemas/v1/user.json',
			schemaVersion: 1,
			username: 'example_user',
			name: 'Example',
			bio: 'Profile bio',
			headerImageUrl: null,
			avatarUrl: avatar,
			itemsCount: publicItems.length,
			items: [{ name: 'Invalid link', url: 'https://example.com/items/wrong' }, publicItems[0], ...publicItems],
		}));
		send.mockResolvedValueOnce({ ok: true, status: 200, headers: new Headers(), text: async () => '', json });

		const preview = await service.handle({ query: { url: `${user}.json?page=2` } } as never, reply as never);
		expect(preview).toMatchObject({ url: user, title: 'Example', description: 'Profile bio', player: { url: null } });
		expect(new URL((preview as { thumbnail: string }).thumbnail).searchParams.get('url')).toBe(avatar);
		const profile = (preview as { polytofuUser: { username: string; avatar: string; hasMoreItems: boolean; items: { title: string; url: string; thumbnail: string }[] } }).polytofuUser;
		expect(profile).toMatchObject({ username: 'example_user', totalItems: 6, hasMoreItems: true });
		expect(new URL(profile.avatar).searchParams.get('url')).toBe(avatar);
		expect(profile.items.map(({ title, url }) => ({ title, url }))).toEqual(publicItems.slice(0, 5).map(({ name, url }) => ({ title: name, url })));
		expect(new URL(profile.items[0].thumbnail).searchParams.get('url')).toBe(image);
		expect(reply.header).toHaveBeenCalledWith('Cache-Control', 'max-age=300');
		expect(send).toHaveBeenCalledExactlyOnceWith(`${user}.json`, expect.any(Object));
	});

	test('falls back to the normal page preview if JSON is unavailable', async () => {
		const { service, getJson, send, reply } = setup();
		send.mockRejectedValueOnce(new Error('unavailable'));
		getJson.mockResolvedValueOnce({ ...summary, url: item, title: 'Generic item' });
		expect(await service.handle({ query: { url: `${item}.json` } } as never, reply as never)).toMatchObject({ title: 'Generic item' });
		expect(new URL(getJson.mock.calls[0][0]).searchParams.get('url')).toBe(item);
	});

	test('does not render structured profile fields from the generic preview fallback', async () => {
		const { service, getJson, send, reply } = setup();
		send.mockRejectedValueOnce(new Error('unavailable'));
		const fallback = { ...summary, url: user, title: 'Generic profile', polytofuUser: { items: [] } };
		getJson.mockResolvedValueOnce(fallback);
		const preview = await service.handle({ query: { url: user } } as never, reply as never);
		expect(preview).toMatchObject({ url: user, title: 'Generic profile' });
		expect(preview).not.toHaveProperty('polytofuUser');
	});

	test('leaves other domains and ぽりとーふ routes to the normal preview', async () => {
		const { service, getJson, send, reply } = setup();
		for (const url of ['https://example.com/items/item123', 'https://polytofu.com/items?category=tool']) {
			await service.handle({ query: { url } } as never, reply as never);
		}
		expect(send).not.toHaveBeenCalled();
		expect(getJson).toHaveBeenCalledTimes(2);
	});
});

describe('Resonite preview handling', () => {
	const url = 'https://go.resonite.com/session/S-Test';
	test('fetches without credentials, coalesces requests and proxies the thumbnail', async () => {
		const { service, getJson, send, reply } = setup(null);
		getJson.mockImplementation(async () => ({ sessionId: 'S-Test', name: 'Public session', description: 'Welcome', hostUsername: 'Host', accessLevel: 'Anyone', hideFromListing: false, isValid: true, hasEnded: false, joinedUsers: 3, totalJoinedUsers: 20, maxUsers: 16, thumbnailUrl: 'https://thumbnails.resonite.com/test.webp' }) as never);
		const results = await Promise.all([url, `${url}?share=1`].map(input => service.handle({ query: { url: input } } as never, reply as never)));
		expect(results[0]).toMatchObject({ title: 'Public session', resonite: { state: 'available', currentUsers: 3, maxUsers: 16 }, thumbnail: expect.stringContaining('https://media.example/preview.webp?') });
		expect(results[1]).toEqual(results[0]);
		expect(new URL((results[0] as { thumbnail: string }).thumbnail).searchParams.has('preview')).toBe(false);
		expect(send).toHaveBeenCalledTimes(1);
		expect(send.mock.calls[0][1]).toMatchObject({ redirect: 'error', headers: { Accept: 'application/json' } });
		expect(JSON.stringify(send.mock.calls)).not.toContain('Authorization');
		expect(reply.header).toHaveBeenCalledWith('Cache-Control', 'max-age=60');
	});
	test('keeps the error card when the provider fails instead of loading an unrelated player', async () => {
		const { service, getJson, reply } = setup(null);
		getJson.mockRejectedValueOnce(new Error('provider unavailable'));
		expect(await service.handle({ query: { url } } as never, reply as never)).toMatchObject({ resonite: { state: 'error' } });
		expect(getJson).toHaveBeenCalledTimes(1);
	});
});
