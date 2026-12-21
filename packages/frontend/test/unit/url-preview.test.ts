/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, type RenderResult } from '@testing-library/vue';
import { defineComponent, KeepAlive, nextTick, ref } from 'vue';
import type { XriftPreview, ResonitePreview, PolytofuItemPreview, PolytofuUserPreview } from 'misskey-js';
import type { SummalyResult } from '@misskey-dev/summaly';
import { preferState } from '../setup.unit.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkUrlPreview from '@/components/MkUrlPreview.vue';
import type { XPost } from '@/components/MkXPostPreview.vue';
import { openImageLightbox } from '@/components/MkImageLightboxController';
import { i18n } from '@/i18n.js';

vi.mock('@/components/MkImageLightboxController', () => ({
	openImageLightbox: vi.fn(),
}));

describe('MkUrlPreview', () => {
	beforeEach(() => {
		fetchMock.mockClear();
		preferState.expandUrlPreviewAutomatically = false;
	});

	const renderPreviewBy = async (summary: Partial<SummalyResult> & { xPost?: XPost; xrift?: XriftPreview; resonite?: ResonitePreview; polytofuItem?: PolytofuItemPreview; polytofuUser?: PolytofuUserPreview }, url = summary.url!): Promise<RenderResult> => {
		if (!summary.player) {
			summary.player = {
				url: null,
				width: null,
				height: null,
				allow: [],
			};
		}

		fetchMock.mockOnceIf((req) => {
			const url = new URL(req.url);
			return url.pathname === '/url';
		}, () => {
			return {
				status: 200,
				body: JSON.stringify(summary),
			};
		});

		const result = render(MkUrlPreview, {
			props: { url },
			global: { directives, components },
		});

		await new Promise(resolve => setTimeout(resolve, 0));

		return result;
	};

	const renderAndOpenPreview = async (summary: Partial<SummalyResult> & { xrift?: XriftPreview }): Promise<HTMLIFrameElement | null> => {
		const mkUrlPreview = await renderPreviewBy(summary);
		const buttons = mkUrlPreview.getAllByRole('button');
		buttons[0].click();
		// Wait for the click event to be fired
		await Promise.resolve();

		return mkUrlPreview.container.querySelector('iframe');
	};

	afterEach(() => {
		fetchMock.resetMocks();
		vi.clearAllMocks();
		cleanup();
		preferState.expandUrlPreviewAutomatically = false;
	});

	const catalystImageBase = 'https://citlali.natsuneko.com/r2/57dd6525-2f7d-4179-b01e-5265ec608e88/8f2c300f-cdf0-4ed8-9e67-bc54aa775007';

	test('shows a Polytofu user handle, avatar, and independently clickable public items', async () => {
		const url = 'https://polytofu.com/users/example';
		const avatar = 'https://media.example/avatar.webp';
		const header = 'https://media.example/header.webp';
		const item = { title: 'Example tool', url: 'https://polytofu.com/items/example', thumbnail: 'https://media.example/item.webp' };
		const result = await renderPreviewBy({
			url,
			title: 'Example',
			thumbnail: header,
			polytofuUser: { username: 'example', avatar, items: [item], totalItems: 2, hasMoreItems: true },
		}, `${url}.json`);

		assert.isOk(result.getByText('@example'));
		assert.lengthOf(result.container.querySelectorAll(`img[src="${avatar}"]`), 1);
		assert.isNull(result.container.querySelector(`[src="${header}"], [style*="${header}"]`));
		assert.match(result.getByRole('img', { name: i18n.ts.polytofuSiteName }).getAttribute('src') ?? '', /\/polytofu\/logo\.webp$/);
		assert.equal(result.getByRole('heading', { name: 'Example' }).closest('a')?.href, url);
		const itemLink = result.getByRole('link', { name: item.title });
		assert.equal(itemLink.getAttribute('href'), item.url);
		assert.isNull(itemLink.parentElement?.closest('a'));
		assert.equal(result.getByRole('link', { name: i18n.ts.polytofuViewAllItems }).getAttribute('href'), url);
	});

	test('shows the handle on a Polytofu profile with no avatar or public items', async () => {
		const result = await renderPreviewBy({
			url: 'https://polytofu.com/users/example',
			title: 'Example',
			polytofuUser: { username: 'example', avatar: null, items: [], totalItems: 0, hasMoreItems: false },
		});
		assert.isOk(result.getByText('@example'));
		assert.isNull(result.queryByRole('list'));
		assert.isOk(result.getByText(i18n.ts.polytofuNoPublicItems));
	});

	test('offers the full list without claiming that public works are absent when a Polytofu profile has more works', async () => {
		const url = 'https://polytofu.com/users/example';
		const result = await renderPreviewBy({
			url,
			title: 'Example',
			polytofuUser: { username: 'example', avatar: null, items: [], totalItems: 3, hasMoreItems: true },
		});

		assert.isNull(result.queryByText(i18n.ts.polytofuNoPublicItems));
		assert.equal(result.getByRole('link', { name: i18n.ts.polytofuViewAllItems }).getAttribute('href'), url);
	});

	test('shows a Polytofu item and a separate author link', async () => {
		const url = 'https://polytofu.com/items/example';
		const author = { name: 'Example', username: 'example', url: 'https://polytofu.com/users/example', avatar: null };
		const result = await renderPreviewBy({
			url,
			title: 'Example tool',
			description: 'Tool description',
			polytofuItem: { category: 'Tool', license: 'MIT License', author },
		}, `${url}.json`);

		assert.equal(result.getByRole('heading', { name: 'Example tool' }).closest('a')?.href, url);
		const authorLink = result.getByRole('link', { name: /Example @example/ });
		assert.equal(authorLink.getAttribute('href'), author.url);
		assert.isNull(authorLink.parentElement?.closest('a'));
		assert.isOk(result.getByText('MIT License'));
	});

	test('renders a Resonite session card from the server preview', async () => {
		const result = await renderPreviewBy({
			url: 'https://go.resonite.com/session/S-Test', title: 'Public session', description: 'Welcome',
			resonite: { type: 'session', state: 'available', creator: 'Host', currentUsers: 4, maxUsers: 16 },
		});
		assert.isNotNull(result.getByRole('link', { name: 'Resoniteで参加' }));
		assert.isNotNull(result.getByText('4/16人'));
		assert.isNull(result.container.querySelector('iframe'));
	});

	test('renders the dedicated XRift event card for an events URL', async () => {
		const result = await renderPreviewBy({
			url: 'https://app.xrift.net/events/3854e7de-a41d-485d-973c-3b6fc6cafeba', title: 'Music event',
			xrift: { type: 'event', state: 'available', creator: null, eventStatus: 'live', currentUsers: 27 },
		});
		assert.isNotNull(result.getByRole('link', { name: 'イベントを見る' }));
		assert.isNotNull(result.getByText('Music event'));
		assert.isNull(result.container.querySelector('iframe'));
	});

	test('uses the Last.fm music card without requesting a generic page preview', () => {
		const url = 'https://www.last.fm/music/King+Gnu/_/GO+GHOST';
		const result = render(MkUrlPreview, { props: { url }, global: { directives, components, stubs: { MkLastFmTrackCard: { template: '<div data-testid="music-card"/>' } } } });
		assert.ok(result.getByTestId('music-card'));
		assert.strictEqual(fetchMock.mock.calls.length, 0);
	});

	test.each(['medium', 'tiny', 'original', 'blur', 'medium/', 'medium?download=1#image'])('Renders a Catalyst direct image (%s) without fetching a page preview', (variant) => {
		const url = `${catalystImageBase}/${variant}`;
		const result = render(MkUrlPreview, { props: { url }, global: { directives, components } });
		const image = result.getByRole('img') as HTMLImageElement;

		assert.strictEqual(image.src, url);
		assert.strictEqual(image.loading, 'lazy');
		assert.strictEqual(result.getByRole('link').getAttribute('href'), url);
		assert.strictEqual(fetchMock.mock.calls.length, 0);
	});

	test('Opens the linked image in the lightbox without changing its variant', async () => {
		const url = `${catalystImageBase}/blur`;
		const result = render(MkUrlPreview, { props: { url }, global: { directives, components } });
		const image = result.getByRole('img') as HTMLImageElement;

		await fireEvent.click(result.getByRole('button'));

		assert.deepEqual(vi.mocked(openImageLightbox).mock.calls, [[{ src: url, alt: image.alt }]]);
	});

	test('Keeps the original link when the direct image fails to load', async () => {
		const url = `${catalystImageBase}/medium`;
		const result = render(MkUrlPreview, { props: { url }, global: { directives, components } });

		await fireEvent.error(result.getByRole('img'));

		assert.isNull(result.queryByRole('img'));
		assert.isNull(result.queryByRole('button'));
		assert.strictEqual(result.getByRole('link').getAttribute('href'), url);
	});

	test('Does not load the direct image when URL preview thumbnails are disabled', () => {
		const originalDataSaver = preferState.dataSaver;
		preferState.dataSaver = { urlPreviewThumbnail: true };
		try {
			const url = `${catalystImageBase}/medium`;
			const result = render(MkUrlPreview, { props: { url }, global: { directives, components } });

			assert.isNull(result.queryByRole('img'));
			assert.isNull(result.queryByRole('button'));
			assert.strictEqual(result.getByRole('link').getAttribute('href'), url);
			assert.strictEqual(fetchMock.mock.calls.length, 0);
		} finally {
			preferState.dataSaver = originalDataSaver;
		}
	});

	test.each([
		`${catalystImageBase}/unknown`,
		`${catalystImageBase}/medium/extra`,
		'https://citlali.natsuneko.com/status/example',
		'https://example.local/r2/user/image/medium',
		'https://citlali.natsuneko.com.example.local/r2/user/image/medium',
	])('Uses the regular preview for other URLs (%s)', async (url) => {
		const result = await renderPreviewBy({ url, description: 'Regular preview' });

		result.getByText('Regular preview');
		assert.isNull(result.queryByRole('img'));
	});

	test('Should render the description', async () => {
		const mkUrlPreview = await renderPreviewBy({
			url: 'https://example.local',
			description: 'Mocked description',
		});
		mkUrlPreview.getByText('Mocked description');
	});

	const xriftSummary = {
		url: 'https://app.xrift.net/world/4b84ca2a-06cc-4351-a2df-adc904eec8e4',
		title: 'School world',
		description: 'An afternoon at school.',
		thumbnail: 'https://example.local/proxied-thumbnail.webp',
		icon: 'https://example.local/proxied-icon.webp',
		sitename: 'XRift',
		xrift: { type: 'world', state: 'available', creator: 'World creator' } as XriftPreview,
	};

	test('renders an XRift world card with its creator and proxied thumbnail', async () => {
		const preview = await renderPreviewBy({ ...xriftSummary });
		preview.getByText('School world');
		preview.getByText('World creator');
		preview.getByText('An afternoon at school.');
		assert.strictEqual(preview.getByRole('img', { name: 'School world' }).getAttribute('src'), xriftSummary.thumbnail);
		const link = preview.getByRole('link');
		assert.strictEqual(link.getAttribute('href'), xriftSummary.url);
		assert.strictEqual(link.getAttribute('target'), '_blank');
		assert.isNull(preview.container.querySelector('iframe'));
	});

	test('hides XRift thumbnails when data saver is enabled', async () => {
		const dataSaver = preferState.dataSaver;
		try {
			preferState.dataSaver = { urlPreviewThumbnail: true };
			const preview = await renderPreviewBy({ ...xriftSummary });
			assert.isNull(preview.queryByRole('img', { name: 'School world' }));
			preview.getByText('World creator');
		} finally {
			preferState.dataSaver = dataSaver;
		}
	});
	test('revalidates XRift metadata instead of reusing an old browser-cached list', async () => {
		await renderPreviewBy({ ...xriftSummary });
		const request = fetchMock.mock.calls.find(([url]) => String(url).startsWith('/url?'));
		assert.strictEqual(request?.[1]?.cache, 'no-cache');
	});
	test('recognizes marketplace item URLs as XRift cards', async () => {
		const preview = await renderPreviewBy({ ...xriftSummary, url: xriftSummary.url.replace('/world/', '/marketplace/'), xrift: { type: 'item', state: 'available', creator: 'Item creator', acquireCount: 15 } });
		preview.getByText('アイテム');
		assert.strictEqual(preview.getByRole('link').getAttribute('href'), xriftSummary.url.replace('/world/', '/marketplace/'));
	});

	test('hides sensitive XRift thumbnails', async () => {
		const preview = await renderPreviewBy({ ...xriftSummary, sensitive: true });
		assert.isNull(preview.queryByRole('img', { name: 'School world' }));
	});

	test.each(['world', 'instance', 'user'])('falls back to an ordinary %s card without XRift metadata', async type => {
		const url = xriftSummary.url!.replace('/world/', `/${type}/`);
		const preview = await renderPreviewBy({ url, title: 'XRift', description: 'Generic OGP' });
		preview.getByText('Generic OGP');
		assert.isNull(preview.queryByText('World creator'));
		assert.isFalse(preview.getByRole('article').hasAttribute('aria-busy'));
		preview.getByRole('heading', { level: 1, name: 'XRift' });
		assert.strictEqual(preview.getByRole('link').getAttribute('href'), url);
	});

	test('Having a player should render a button', async () => {
		const mkUrlPreview = await renderPreviewBy({
			url: 'https://example.local',
			player: {
				url: 'https://example.local/player',
				width: null,
				height: null,
				allow: [],
			},
		});
		const buttons = mkUrlPreview.getAllByRole('button');
		assert.strictEqual(buttons.length, 2, 'two buttons');
	});

	test.each([
		{ expandAutomatically: false, sensitive: false, expanded: false },
		{ expandAutomatically: true, sensitive: false, expanded: true },
		{ expandAutomatically: true, sensitive: true, expanded: false },
	])('player auto-expansion respects preference and sensitivity ($expandAutomatically, $sensitive)', async ({ expandAutomatically, sensitive, expanded }) => {
		preferState.expandUrlPreviewAutomatically = expandAutomatically;
		const view = await renderPreviewBy({
			url: 'https://example.local',
			title: 'Preview title',
			sensitive,
			player: { url: 'https://example.local/player', width: null, height: null, allow: [] },
		});
		await vi.waitFor(() => {
			if (expanded) assert.isNotNull(view.container.querySelector('iframe'));
			else {
				assert.isNotNull(view.queryByRole('heading', { name: 'Preview title' }));
				assert.isNull(view.container.querySelector('iframe'));
			}
		});
	});

	test('a metadata response received while deactivated does not auto-open its player on reactivation', async () => {
		preferState.expandUrlPreviewAutomatically = true;
		const response = Promise.withResolvers<{ status: number; body: string }>();
		fetchMock.mockOnceIf(req => new URL(req.url).pathname === '/url', () => response.promise);
		const showing = ref(true);
		const Wrapper = defineComponent({
			components: { MkUrlPreview, KeepAlive },
			setup: () => ({ showing }),
			template: '<KeepAlive><MkUrlPreview v-if="showing" url="https://example.local"/></KeepAlive>',
		});
		const view = render(Wrapper, { global: { directives, components } });
		await vi.waitFor(() => assert.isTrue(fetchMock.mock.calls.some(([request]) => typeof request === 'string' && request.startsWith('/url?'))));
		showing.value = false;
		await nextTick();
		response.resolve({ status: 200, body: JSON.stringify({
			url: 'https://example.local', title: 'Deferred preview', sensitive: false,
			player: { url: 'https://example.local/player', width: null, height: null, allow: [] },
		}) });
		await new Promise(resolve => setTimeout(resolve, 0));
		await nextTick();
		showing.value = true;
		await nextTick();
		await vi.waitFor(() => assert.isNotNull(view.queryByRole('heading', { name: 'Deferred preview' })));
		assert.isNull(view.container.querySelector('iframe'));
	});

	test('Having a player should setup the iframe', async () => {
		const iframe = await renderAndOpenPreview({
			url: 'https://example.local',
			player: {
				url: 'https://example.local/player',
				width: null,
				height: null,
				allow: [],
			},
		});
		assert.exists(iframe, 'iframe should exist');
		assert.strictEqual(iframe?.src, 'https://example.local/player?autoplay=1&auto_play=1');
		assert.strictEqual(
			iframe?.sandbox.toString(),
			'allow-popups allow-popups-to-escape-sandbox allow-scripts allow-storage-access-by-user-activation allow-same-origin',
		);
	});

	test('Having a player with `allow` field should set permissions', async () => {
		const iframe = await renderAndOpenPreview({
			url: 'https://example.local',
			player: {
				url: 'https://example.local/player',
				width: null,
				height: null,
				allow: ['fullscreen', 'web-share'],
			},
		});
		assert.exists(iframe, 'iframe should exist');
		assert.strictEqual(iframe?.allow, 'fullscreen;web-share');
	});

	test('A Summaly proxy response without allow falls back to the default', async () => {
		const iframe = await renderAndOpenPreview({
			url: 'https://example.local',
			player: {
				url: 'https://example.local/player',
				width: null,
				height: null,
				allow: undefined as any,
			},
		});
		assert.exists(iframe, 'iframe should exist');
		assert.strictEqual(iframe?.allow, 'autoplay;encrypted-media;fullscreen');
	});

	test('Filtering the allow list from the Summaly proxy', async () => {
		const iframe = await renderAndOpenPreview({
			url: 'https://example.local',
			player: {
				url: 'https://example.local/player',
				width: null,
				height: null,
				allow: ['autoplay', 'camera', 'fullscreen'],
			},
		});
		assert.exists(iframe, 'iframe should exist');
		assert.strictEqual(iframe?.allow, 'autoplay;fullscreen');
	});

	test('Having a player width should keep the fixed aspect ratio', async () => {
		const iframe = await renderAndOpenPreview({
			url: 'https://example.local',
			player: {
				url: 'https://example.local/player',
				width: 400,
				height: 200,
				allow: [],
			},
		});
		assert.exists(iframe, 'iframe should exist');
		assert.strictEqual(iframe?.parentElement?.style.paddingTop, '50%');
	});

	test('Having a player width should keep the fixed height', async () => {
		const iframe = await renderAndOpenPreview({
			url: 'https://example.local',
			player: {
				url: 'https://example.local/player',
				width: null,
				height: 200,
				allow: [],
			},
		});
		assert.exists(iframe, 'iframe should exist');
		assert.strictEqual(iframe?.parentElement?.style.paddingTop, '200px');
	});

	const post = {
		url: 'https://x.com/threejs/status/2134808917549154665',
		title: 'Three.js',
		xPost: {
			handle: 'threejs',
			createdAt: null,
			media: [{ image: '/proxy/preview.webp', video: '/url?url=https%3A%2F%2Fx.com%2Fthreejs%2Fstatus%2F2134808917549154665&xVideo=0', duration: 23, alt: '' }],
		},
	};

	test('shows a poster for a video-only post and loads video on demand', async () => {
		const view = await renderPreviewBy(post);
		view.getByText('@threejs');
		view.getByText('0:23');
		assert.isNull(view.container.querySelector('video'));
		assert.strictEqual(view.container.querySelector('img')?.getAttribute('src'), '/proxy/preview.webp');
		assert.exists(view.container.querySelector(`a[href="${post.url}"]`));
		view.getAllByRole('button')[0].click();
		await Promise.resolve();
		assert.strictEqual(view.container.querySelector('video')?.getAttribute('src'), post.xPost.media[0].video);
	});

	test('offers a separate new-tab button even without a usable summary', async () => {
		const view = await renderPreviewBy({ url: post.url, title: 'X' });
		const link = view.getByRole('link');
		assert.strictEqual(link.getAttribute('href'), post.url);
		assert.strictEqual(link.getAttribute('target'), '_blank');
		assert.include(link.getAttribute('rel'), 'noopener');
		assert.isNull(view.queryByText('X'));
		assert.exists(view.getByRole('button'));
	});

	test('keeps the text and suppresses sensitive media', async () => {
		const view = await renderPreviewBy({ ...post, description: 'Post text', sensitive: true });
		view.getByText('Post text');
		assert.isNull(view.container.querySelector('img, video'));
	});

	test('Loading a tweet in iframe', async () => {
		const iframe = await renderAndOpenPreview({
			url: 'https://twitter.com/i/web/status/1685072521782325249',
		});
		assert.exists(iframe, 'iframe should exist');
		assert.strictEqual(iframe?.getAttribute('allow'), 'fullscreen;web-share');
		assert.strictEqual(iframe?.getAttribute('sandbox'), 'allow-popups allow-popups-to-escape-sandbox allow-scripts allow-same-origin');
	});

	test('Loading a post in iframe', async () => {
		const iframe = await renderAndOpenPreview({
			url: 'https://x.com/i/web/status/1685072521782325249',
		});
		assert.exists(iframe, 'iframe should exist');
		assert.strictEqual(iframe?.getAttribute('allow'), 'fullscreen;web-share');
		assert.strictEqual(iframe?.getAttribute('sandbox'), 'allow-popups allow-popups-to-escape-sandbox allow-scripts allow-same-origin');
	});
});
