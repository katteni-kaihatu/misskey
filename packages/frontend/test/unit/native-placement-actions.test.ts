/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { defineComponent, h, ref } from 'vue';
import { EventEmitter } from 'eventemitter3';
import type { entities } from 'misskey-js';
import { useNote } from '@/composables/use-note.js';
import { store } from '@/store.js';
import NotePlacements from '@/components/MkNotePlacements.vue';

const { api, popupMenu, confirm } = vi.hoisted(() => ({ api: vi.fn(async (path: string) => path === 'i/registry/keys' ? [] : {}), popupMenu: vi.fn(async (_items: unknown) => {}), confirm: vi.fn(async () => ({ canceled: false })) }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));
vi.mock('@/os.js', () => ({ popupMenu, confirm, apiWithDialog: api }));
vi.mock('@/i.js', () => ({ iAmModerator: false, $i: { id: 'author', username: 'author', policies: {}, mutedWords: [], hardMutedWords: [] } }));
vi.mock('@/router.js', () => ({ mainRouter: { currentRoute: { value: {} } }, useRouter: vi.fn() }));
vi.mock('@/events.js', () => ({ useGlobalEvent: vi.fn(), globalEvents: { emit: vi.fn() } }));
const stream = Object.assign(new EventEmitter(), { send: vi.fn() });
vi.mock('@/stream.js', () => ({ useStream: () => stream }));
vi.mock('@/store.js', () => ({ store: { s: { realtimeMode: true } } }));
vi.mock('@@/js/interval.js', () => ({ createVisibilityAwareInterval: vi.fn() }));
vi.mock('@/utility/extended-reactions.js', () => ({ supportsExtendedReactions: () => false }));
vi.mock('@/utility/achievements.js', () => ({ claimAchievement: vi.fn() }));
vi.mock('@/utility/get-user-menu.js', () => ({ getUserMenu: vi.fn() }));
vi.mock('@/plugin.js', () => ({ getPluginHandlers: () => [] }));
vi.mock('@/utility/check-word-mute.js', () => ({ checkWordMute: () => false }));
vi.mock('@/i18n.js', () => ({ i18n: {
	ts: { _multiNote: { placements: 'Placements', defaultDestination: 'Default', pending: 'Pending', failed: 'Failed', retryPlacement: 'Retry', removed: 'Removed', noPlacements: 'None' } },
	tsx: { _multiNote: { removePlacement: () => 'Remove', confirmRemove: () => 'Confirm', moreChannels: ({ count }: { count: number }) => `More ${count}` } },
} }));
afterEach(() => {
	cleanup();
	store.s.realtimeMode = true;
	api.mockReset();
	vi.useRealTimers();
});

function renderPendingNote(overrides: Partial<entities.Note> = {}) {
	const route = { canonicalUri: 'https://site.test/notes/note', origin: 'https://peer.test', channelId: 'channel', name: 'Talk', color: '#888', state: 'pending' as const };
	const note = { id: 'note', multiNoteKind: 'root', includeDefault: true, channelPlacements: [route], text: 'Hello', files: [],
		userId: 'author', user: { id: overrides.userId ?? 'author', host: null }, visibility: 'public', createdAt: new Date().toISOString(),
		reactions: {}, reactionEmojis: {}, reactionCount: 0, ...overrides } as entities.Note;
	let displayed: entities.Note;
	const card = defineComponent({
		setup() {
			displayed = useNote({ note }).appearNote;
			return () => h(NotePlacements, { placements: displayed.channelPlacements, includeDefault: displayed.includeDefault });
		},
	});
	const view = render(card, { global: { stubs: { MkA: { props: ['to'], template: '<a :href="to"><slot/></a>' } } } });
	return { view, route, displayed: displayed! };
}

test.each(['author', 'other'])('shows the channel name without a pending label and refreshes a post by %s without resending', async userId => {
	vi.useFakeTimers();
	const { view, route, displayed } = renderPendingNote({ userId });
	api.mockClear().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
		id: 'note', text: 'Other text', channelPlacements: [{ ...route, state: 'active' }],
	});
	expect(view.container.querySelector('a')).toBeNull();
	expect(view.getByText('Talk @peer.test').tagName).toBe('SPAN');
	await vi.advanceTimersByTimeAsync(4000);
	expect(displayed.channelPlacements?.[0].state).toBe('pending');
	await vi.advanceTimersByTimeAsync(8000);
	expect(view.container.querySelector('a')?.textContent).toContain('Talk');
	expect(displayed.text).toBe('Hello');
	await vi.advanceTimersByTimeAsync(150000);
	expect(api.mock.calls.map(([path]) => path)).toEqual(['notes/show', 'notes/show']);
});

test('refreshes a viewer without pending metadata on a matching stream event, even after the fallback expires', async () => {
	vi.useFakeTimers();
	const { view, route, displayed } = renderPendingNote({ userId: 'other', channelPlacements: [] });
	api.mockClear().mockResolvedValue({ id: 'note', channelPlacements: [] });
	await vi.advanceTimersByTimeAsync(300000);
	expect(api).toHaveBeenCalledTimes(5);
	api.mockClear().mockResolvedValueOnce({ id: 'note', channelPlacements: [{ ...route, state: 'active' }] });
	const event = { id: 'note', type: 'channelPlacementsUpdated', body: {} };
	stream.emit('noteUpdated', { ...event, id: 'unrelated' });
	await vi.advanceTimersByTimeAsync(200);
	expect(api).not.toHaveBeenCalled();
	stream.emit('noteUpdated', event);
	stream.emit('noteUpdated', event);
	await vi.advanceTimersByTimeAsync(200);
	expect(view.getByRole('link').textContent).toContain('Talk');
	expect(api).toHaveBeenCalledTimes(1);
	const active = displayed.channelPlacements![0];
	api.mockResolvedValueOnce({ id: 'note', channelPlacements: [active, { ...active, name: 'Second', channelId: 'second' }] });
	stream.emit('noteUpdated', event);
	await vi.advanceTimersByTimeAsync(200);
	expect(view.getAllByRole('link')).toHaveLength(2);
	view.unmount();
	stream.emit('noteUpdated', event);
	await vi.advanceTimersByTimeAsync(300000);
	expect(api).toHaveBeenCalledTimes(2);
});

test('recovers a missed confirmation for a fresh viewer, without polling old or unrelated notes', async () => {
	vi.useFakeTimers();
	const { view, route } = renderPendingNote({ userId: 'other', channelPlacements: [] });
	renderPendingNote({ userId: 'other', channelPlacements: [], createdAt: new Date(Date.now() - 600000).toISOString() });
	renderPendingNote({ userId: 'other', multiNoteKind: undefined, channelPlacements: [] });
	api.mockClear().mockResolvedValue({ id: 'note', channelPlacements: [{ ...route, state: 'active' }] });
	await vi.advanceTimersByTimeAsync(300000);
	expect(view.container.querySelector('a')?.textContent).toContain('Talk');
	expect(api).toHaveBeenCalledTimes(1);
});

test.each([true, false])('recovers a delayed second destination after reconnection or by polling (realtime %s)', async realtime => {
	vi.useFakeTimers();
	store.s.realtimeMode = realtime;
	const local = { canonicalUri: 'https://site.test/notes/note', origin: 'https://site.test', channelId: 'local', name: 'Local', color: '#888', state: 'active' as const };
	const { view, route } = renderPendingNote({ userId: 'other', channelPlacements: [local] });
	api.mockClear().mockResolvedValueOnce({ id: 'note', channelPlacements: [local] })
		.mockResolvedValueOnce({ id: 'note', channelPlacements: [local, { ...route, state: 'active' }] });
	await vi.advanceTimersByTimeAsync(4000);
	expect(view.getAllByRole('link')).toHaveLength(1);
	if (realtime) stream.emit('_connected_');
	await vi.advanceTimersByTimeAsync(realtime ? 200 : 8000);
	expect(view.getAllByRole('link')).toHaveLength(2);
	await vi.advanceTimersByTimeAsync(150000);
	expect(api).toHaveBeenCalledTimes(2);
});

test('a confirmation supersedes an older request and ignores unavailable channel data', async () => {
	vi.useFakeTimers();
	const { view, route } = renderPendingNote({ userId: 'other', channelPlacements: [] });
	const first = Promise.withResolvers<object>();
	api.mockClear().mockReturnValueOnce(first.promise)
		.mockResolvedValueOnce({ id: 'note', channelPlacementsUnavailable: true, channelPlacements: [{ ...route, state: 'active', name: 'Unavailable' }] })
		.mockResolvedValueOnce({ id: 'note', channelPlacements: [{ ...route, state: 'active' }] });
	await vi.advanceTimersByTimeAsync(4000);
	stream.emit('noteUpdated', { id: 'note', type: 'channelPlacementsUpdated', body: {} });
	await vi.advanceTimersByTimeAsync(200);
	expect(view.container.textContent).toBe('Default');
	await vi.advanceTimersByTimeAsync(4000);
	first.resolve({ id: 'note', channelPlacements: [] });
	await vi.advanceTimersByTimeAsync(150000);
	expect(view.getByRole('link').textContent).toContain('Talk');
	expect(api).toHaveBeenCalledTimes(3);
});

test('keeps pending destinations in the preview and overflow without labelling a channel-only post as empty', async () => {
	const { view, route, displayed } = renderPendingNote({ includeDefault: false });
	expect(view.container.textContent).toBe('Talk @peer.test');
	const active = ['A', 'B', 'C'].map(name => ({ ...route, state: 'active' as const, channelId: name, name }));
	displayed.channelPlacements = [route, ...active];
	await waitFor(() => expect(view.container.querySelectorAll('a')).toHaveLength(2));
	await fireEvent.click(view.getByText('More 1'));
	expect(view.container.querySelectorAll('a')).toHaveLength(3);
	expect(view.getByText('Talk @peer.test').tagName).toBe('SPAN');
});

test('does not overwrite a manual removal with a late placement response', async () => {
	vi.useFakeTimers();
	const { displayed, route } = renderPendingNote();
	const response = Promise.withResolvers<object>();
	api.mockClear().mockReturnValueOnce(response.promise);
	await vi.advanceTimersByTimeAsync(4000);
	expect(api).toHaveBeenCalledTimes(1);
	displayed.channelPlacements = [{ ...route, state: 'removed' }];
	response.resolve({ id: 'note', channelPlacements: [{ ...route, state: 'active' }] });
	await vi.advanceTimersByTimeAsync(150000);
	expect(displayed.channelPlacements[0].state).toBe('removed');
	expect(api).toHaveBeenCalledTimes(1);
});

test('keeps checking until every channel has a result, including failures', async () => {
	vi.useFakeTimers();
	const { displayed, route, view } = renderPendingNote();
	const other = { ...route, channelId: 'other', name: 'Other' };
	displayed.channelPlacements = [route, other];
	const active = { ...route, state: 'active' };
	api.mockClear()
		.mockResolvedValueOnce({ id: 'note', channelPlacements: [active, other] })
		.mockResolvedValueOnce({ id: 'note', channelPlacements: [active, { ...other, state: 'failed' }] });
	await vi.advanceTimersByTimeAsync(4000);
	expect(displayed.channelPlacements.map(item => item.state)).toEqual(['active', 'pending']);
	await vi.advanceTimersByTimeAsync(150000);
	expect(displayed.channelPlacements.map(item => item.state)).toEqual(['active', 'failed']);
	expect(view.container.textContent).toContain('Failed');
	expect(api).toHaveBeenCalledTimes(2);
});

test('bounds checks for unresolved placements and stops them on unmount', async () => {
	vi.useFakeTimers();
	const { view, route } = renderPendingNote();
	api.mockClear().mockResolvedValue({ id: 'note', channelPlacements: [route] });
	await vi.advanceTimersByTimeAsync(300000);
	expect(api).toHaveBeenCalledTimes(5);
	view.unmount();
	renderPendingNote().view.unmount();
	await vi.advanceTimersByTimeAsync(300000);
	expect(api).toHaveBeenCalledTimes(5);
});

test.each([['active', 'removed'], ['failed', 'active']])('refreshes native placement chips and the renote action when a placement changes from %s to %s', async (before, after) => {
	const route = { canonicalUri: 'https://site.test/notes/note', origin: 'https://site.test', channelId: 'channel', name: 'Talk', color: '#888', state: before, isArchived: false, canRemove: before === 'active', canRetry: before === 'failed' };
	const note = { id: 'note', uri: route.canonicalUri, multiNoteKind: 'root', includeDefault: false, channelPlacements: [route], text: 'Hello', files: [], userId: 'author', user: { id: 'author', host: null }, visibility: 'public', reactions: {}, reactionEmojis: {}, reactionCount: 0 } as unknown as entities.Note;
	api.mockImplementation(async path => path === 'notes/show' ? { ...note, channelPlacements: [{ ...route, state: after, canRemove: false }] } : {});
	const card = defineComponent({
		setup() {
			const menuButton = ref<HTMLElement | null>(null);
			const { appearNote, canRenote, showMenu } = useNote({ note }, { menuButton });
			return () => h('div', [
				h(NotePlacements, { placements: appearNote.channelPlacements, includeDefault: false }),
				h('button', { ref: menuButton, onClick: showMenu }, 'Menu'),
				canRenote.value ? h('button', 'Renote') : null,
			]);
		},
	});
	const view = render(card, { global: { stubs: { MkA: { template: '<a><slot/></a>' } } } });
	expect(!!view.queryByText('Renote')).toBe(before === 'active');
	await fireEvent.click(view.getByText('Menu'));
	const items = popupMenu.mock.lastCall![0] as { text?: string; children?: { action: () => Promise<void> }[] }[];
	await items.find(item => item.text === 'Placements')!.children![0].action();
	await waitFor(() => expect(!!view.queryByText('Renote')).toBe(after === 'active'));
	expect(view.getByText(after === 'active' ? /^Talk/ : /Talk.*Removed/)).toBeTruthy();
});
