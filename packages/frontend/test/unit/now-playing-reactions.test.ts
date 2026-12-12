/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import locales from 'i18n';
import { nextTick } from 'vue';
import type { UsersListeningResponse } from 'misskey-js/entities.js';
import { updateI18n } from '@/i18n.js';
import Item from '@/components/MkNowPlayingReactions.vue';
import Widget from '@/widgets/WidgetNowPlaying.vue';

const { api, pickEmoji } = vi.hoisted(() => ({ api: vi.fn(), pickEmoji: vi.fn() }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));
vi.mock('@/i.js', () => ({ $i: { id: 'viewer' } }));
vi.mock('@/os.js', () => ({ alert: vi.fn(), pickEmoji }));
vi.mock('@/components/MkReactionIcon.vue', () => ({ default: { template: '<span/>' } }));
vi.mock('@/components/MkNowPlayingCover.vue', () => ({ default: { template: '<span/>' } }));
vi.mock('@/utility/share-now-playing.js', () => ({ shareNowPlaying: vi.fn() }));
vi.mock('@/widgets/widget.js', () => ({ useWidgetPropsManager: () => ({ widgetProps: { showHeader: true }, configure: vi.fn() }) }));
vi.mock('@@/js/use-interval.js', () => ({ useInterval: (callback: () => void) => callback() }));
const row = (id = 'ac43b8ce-560a-4599-9411-22c64801a4cd'): UsersListeningResponse[number] => ({
	user: { id: 'author', name: null, username: 'author', host: null, avatarUrl: '/avatar.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'unknown' },
	track: { title: 'Song', artist: 'Artist', url: 'https://www.last.fm/music/Artist', imageUrl: null, album: null },
	listeningId: id, reactions: { '🎵': 1 }, myReaction: null,
});
beforeEach(() => { api.mockReset(); pickEmoji.mockReset(); updateI18n(locales['ja-JP']); });
afterEach(cleanup);

test('adds and removes a current-song reaction with the server count', async () => {
	api.mockResolvedValueOnce({ reactions: { '🎵': 2 }, myReaction: '🎵' }).mockResolvedValueOnce({ reactions: { '🎵': 1 }, myReaction: null });
	const item = row(); const view = render(Item, { props: { item } });
	await fireEvent.click(view.getByRole('button', { name: '🎵 1件' }));
	const reacted = await view.findByRole('button', { name: '🎵 2件' });
	expect(reacted.getAttribute('aria-pressed')).toBe('true');
	expect(api.mock.calls[0]).toEqual(['users/listening/react', { userId: 'author', listeningId: item.listeningId, reaction: '🎵' }]);
	await fireEvent.click(reacted);
	expect((await view.findByRole('button', { name: '🎵 1件' })).getAttribute('aria-pressed')).toBe('false');
	expect(api.mock.calls[1][1].reaction).toBeNull();
});

test('a song change while the emoji picker is open does not react to the new song', async () => {
	let choose!: (value: string) => void;
	pickEmoji.mockImplementation(() => new Promise(resolve => { choose = resolve; }));
	const view = render(Item, { props: { item: row() } });
	await fireEvent.click(view.getByRole('button', { name: 'この曲にリアクション' }));
	await view.rerender({ item: row('407ffbae-50bc-4f1f-94b5-043a57339f3e') });
	choose('🎵'); await nextTick();
	expect(api).not.toHaveBeenCalled();
});

test('a stale playback refreshes the widget without showing a generic error', async () => {
	api.mockRejectedValueOnce({ code: 'NOW_PLAYING_CHANGED' });
	const view = render(Item, { props: { item: row() } });
	await fireEvent.click(view.getByRole('button', { name: '🎵 1件' })); await nextTick();
	expect(view.emitted().changed).toHaveLength(1);
});

test.each(['before', 'during'])('a poll started %s a mutation cannot undo it or change the next click into another add', async timing => {
	let finishOldPoll!: (value: unknown) => void;
	let finishFreshPoll!: (value: unknown) => void;
	let finishMutation!: (value: unknown) => void;
	let mutations = 0;
	let polls = 0;
	const item = row();
	api.mockImplementation((endpoint: string, params: { reaction?: string | null }) => {
		if (endpoint === 'users/listening/react') {
			if (++mutations === 1) return new Promise(resolve => { finishMutation = resolve; });
			return Promise.resolve({ reactions: { '🎵': params.reaction ? 2 : 1 }, myReaction: params.reaction });
		}
		polls++;
		if (polls === 1) return Promise.resolve([item]);
		if (polls === 2) return new Promise(resolve => { finishOldPoll = resolve; });
		return new Promise(resolve => { finishFreshPoll = resolve; });
	});
	const view = render(Widget, { props: { widget: { id: 'widget', data: { showHeader: true } } }, global: { stubs: {
		MkContainer: { template: '<div><slot name="func" buttonStyleClass="control"/><slot/></div>' }, MkAvatar: true, MkLoading: true,
	} } });
	await view.findByRole('button', { name: '🎵 1件' });
	if (timing === 'before') await fireEvent.click(view.getByRole('button', { name: 'リロード' }));
	await fireEvent.click(view.getByRole('button', { name: '🎵 1件' }));
	if (timing === 'during') await fireEvent.click(view.getByRole('button', { name: 'リロード' }));
	finishMutation({ reactions: { '🎵': 2 }, myReaction: '🎵' });
	await view.findByRole('button', { name: '🎵 2件' });
	finishOldPoll([item]); await nextTick(); await nextTick(); await nextTick();
	expect(view.getByRole('button', { name: '🎵 2件' }).getAttribute('aria-pressed')).toBe('true');
	await fireEvent.click(view.getByRole('button', { name: '🎵 2件' }));
	expect(api.mock.calls.filter(call => call[0] === 'users/listening/react').at(-1)?.[1].reaction).toBeNull();
	finishFreshPoll([item]);
});
