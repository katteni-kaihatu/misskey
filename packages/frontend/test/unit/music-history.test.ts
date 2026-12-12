/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import locales from 'i18n';
import type { MusicHistoryListResponse } from 'misskey-js/entities.js';
import { updateI18n } from '@/i18n.js';
import Feed from '@/components/MkMusicHistoryFeed.vue';
import Item from '@/components/MkMusicHistoryItem.vue';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));
vi.mock('@/i.js', () => ({ $i: { id: 'viewer' } }));
vi.mock('@/os.js', () => ({ alert: vi.fn(), confirm: vi.fn(), pickEmoji: vi.fn() }));
vi.mock('@/components/MkNowPlayingCover.vue', () => ({ default: { template: '<span/>' } }));
vi.mock('@/components/MkReactionIcon.vue', () => ({ default: { template: '<span/>' } }));
vi.mock('@/components/MkButton.vue', () => ({ default: { template: '<button><slot/></button>' } }));
const row = (id: string): MusicHistoryListResponse[number] => ({ id, playedAt: new Date().toISOString(), visibility: 'public', user: { id: 'author', username: 'author', host: null,
	name: 'Author', avatarUrl: '/avatar.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'unknown' },
	track: { title: id, artist: 'Artist', url: 'https://www.last.fm/music/Artist', imageUrl: null, album: null }, reactions: { '🎵': 1 }, myReaction: null });
const global = { stubs: {
	MkButton: { template: '<button><slot/></button>' },
	MkMusicHistoryItem: { props: ['entry'], template: '<span>{{ entry.track.title }}</span>' },
	MkAvatar: true, MkA: { template: '<a><slot/></a>' }, MkTime: true, MkUserName: true,
	MkNowPlayingCover: true, MkReactionIcon: true, MkLoading: true,
} };

beforeEach(() => {
	api.mockReset(); updateI18n(locales['ja-JP']);
	Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(cleanup);

test('a late global response cannot replace the following feed', async () => {
	let old!: (value: unknown) => void;
	api.mockImplementationOnce(() => new Promise(resolve => { old = resolve; })).mockResolvedValueOnce([row('followed song')]);
	const view = render(Feed, { props: { mode: 'global', paginated: true }, global });
	await view.rerender({ mode: 'following' });
	await view.findByText('followed song');
	old([row('old global song')]);
	await nextTick();
	expect(view.queryByText('old global song')).toBeNull();
	expect(view.getByText('followed song')).toBeTruthy();
});

test('loads another bounded page using its last ID and resets the cursor on filter changes', async () => {
	api.mockResolvedValueOnce([row('new'), row('older')]).mockResolvedValueOnce([row('oldest')]).mockResolvedValueOnce([]);
	const view = render(Feed, { props: { mode: 'global', pageSize: 2, paginated: true }, global });
	await view.findByText('older');
	await fireEvent.click(view.getByRole('button', { name: 'もっと見る' }));
	await view.findByText('oldest');
	expect(api.mock.calls[1][1]).toEqual({ mode: 'global', limit: 2, untilId: 'older' });
	expect(view.queryByRole('button', { name: 'もっと見る' })).toBeNull();
	await view.rerender({ mode: 'following' });
	expect(api.mock.calls[2][1]).toEqual({ mode: 'following', limit: 2 });
	expect(view.queryByText('oldest')).toBeNull();
});

test('toggles a reaction and refreshes the displayed count and selection from the server', async () => {
	const entry = row('reactable song');
	api.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ...entry, myReaction: '🎵', reactions: { '🎵': 2 } })
		.mockResolvedValueOnce(undefined).mockResolvedValueOnce(entry);
	const view = render(Item, { props: { entry }, global: { stubs: { ...global.stubs, MkMusicHistoryItem: false } } });
	await fireEvent.click(view.getByRole('button', { name: '🎵 1件' }));
	const reacted = await view.findByRole('button', { name: '🎵 2件' });
	expect(reacted.getAttribute('aria-pressed')).toBe('true');
	expect(api.mock.calls[0].slice(0, 2)).toEqual(['music-history/reactions/create', { entryId: entry.id, reaction: '🎵' }]);
	await fireEvent.click(reacted);
	expect((await view.findByRole('button', { name: '🎵 1件' })).getAttribute('aria-pressed')).toBe('false');
	expect(api.mock.calls[2].slice(0, 2)).toEqual(['music-history/reactions/delete', { entryId: entry.id }]);
});
