/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, shallowRef } from 'vue';
import type { App, ShallowRef } from 'vue';
import type { User } from 'misskey-js/entities.js';
import { useNowPlaying } from '@/composables/use-now-playing.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import type { NowPlayingTrack } from '@/utility/now-playing.js';

vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));
const apps: App[] = [];
const track = { title: 'A long song', artist: 'Artist', url: 'https://www.last.fm/music/test' };

function mount(user: ShallowRef<User | null>) {
	let value!: ShallowRef<NowPlayingTrack | null>;
	const app = createApp(defineComponent({
		setup() {
			value = useNowPlaying(() => user.value);
			return () => h('div', value.value?.title);
		},
	}));
	app.mount(document.createElement('div'));
	apps.push(app);
	return () => value.value;
}

function user(id = 'alice', extra: Partial<User> = {}): User {
	return { id, host: null, hasMusicStatus: true, ...extra } as User;
}

beforeEach(() => {
	vi.useFakeTimers();
	Object.defineProperty(document, 'hidden', { configurable: true, value: false });
	vi.mocked(misskeyApi).mockReset();
	vi.mocked(misskeyApi).mockResolvedValue([{ userId: 'alice', track }]);
});

afterEach(() => {
	for (const app of apps.splice(0)) app.unmount();
	vi.useRealTimers();
});

describe('shared music status', () => {
	test('keeps five-second request ticks when a response takes more than one second', async () => {
		vi.mocked(misskeyApi).mockImplementation(() => new Promise(resolve => {
			setTimeout(() => resolve([{ userId: 'alice', track }]), 1400);
		}));
		const value = mount(shallowRef<User | null>(user()));
		await vi.advanceTimersByTimeAsync(1500);
		expect(value()).toEqual(track);
		expect(misskeyApi).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(3500);
		expect(misskeyApi).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(1400);
	});

	test('batches avatar/header consumers and releases polling on unmount', async () => {
		const current = shallowRef<User | null>(user());
		const avatar = mount(current);
		const header = mount(current);
		await vi.advanceTimersByTimeAsync(100);
		expect(misskeyApi).toHaveBeenCalledTimes(1);
		expect(misskeyApi).toHaveBeenCalledWith('users/now-playing', { userIds: ['alice'] }, undefined, expect.any(AbortSignal));
		expect(avatar()).toEqual(track);
		expect(header()).toEqual(track);
		for (const app of apps.splice(0)) app.unmount();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(misskeyApi).toHaveBeenCalledTimes(1);
	});

	test('does not query users without a music lookup hint', async () => {
		mount(shallowRef(user('off', { hasMusicStatus: false })));
		mount(shallowRef(user('remote', { host: 'example.com', hasMusicStatus: false })));
		await vi.advanceTimersByTimeAsync(100);
		expect(misskeyApi).not.toHaveBeenCalled();
	});

	test('queries paired users and synthetic peer IDs when the server supplies the hint', async () => {
		mount(shallowRef(user('alice', { host: 'paired.example' })));
		mount(shallowRef(user('gridspace:peer', { host: 'paired.example' })));
		await vi.advanceTimersByTimeAsync(100);
		expect(misskeyApi).toHaveBeenCalledWith('users/now-playing', { userIds: ['alice', 'gridspace:peer'] }, undefined, expect.any(AbortSignal));
	});

	test('clears an explicit server stop immediately, buffers retrieval failures and clears revoked publication', async () => {
		const current = shallowRef<User | null>(user());
		const value = mount(current);
		await vi.advanceTimersByTimeAsync(100);
		expect(value()).toEqual(track);
		vi.mocked(misskeyApi).mockResolvedValueOnce([{ userId: 'alice', track: null }]);
		await vi.advanceTimersByTimeAsync(5000);
		expect(value()).toBeNull();
		await vi.advanceTimersByTimeAsync(5000);
		expect(value()).toEqual(track);
		vi.mocked(misskeyApi).mockRejectedValueOnce(new Error('offline'));
		await vi.advanceTimersByTimeAsync(5000);
		expect(value()).toEqual(track);
		current.value = user('alice', { hasMusicStatus: false });
		await nextTick();
		expect(value()).toBeNull();
		await vi.advanceTimersByTimeAsync(5000);
		expect(misskeyApi).toHaveBeenCalledTimes(4);
	});

	test('does not extend the grace period through repeated failed requests', async () => {
		const value = mount(shallowRef<User | null>(user()));
		await vi.advanceTimersByTimeAsync(100);
		vi.mocked(misskeyApi).mockRejectedValue(new Error('offline'));
		await vi.advanceTimersByTimeAsync(29_000);
		expect(value()).toEqual(track);
		await vi.advanceTimersByTimeAsync(6000);
		expect(value()).toBeNull();
	});

	test('replaces a held song on the next successful response', async () => {
		const value = mount(shallowRef<User | null>(user()));
		await vi.advanceTimersByTimeAsync(100);
		vi.mocked(misskeyApi).mockRejectedValueOnce(new Error('offline'));
		await vi.advanceTimersByTimeAsync(5000);
		expect(value()).toEqual(track);
		const next = { ...track, title: 'Next song' };
		vi.mocked(misskeyApi).mockResolvedValue([{ userId: 'alice', track: next }]);
		await vi.advanceTimersByTimeAsync(5000);
		expect(value()).toEqual(next);
	});

	test('suppresses background polling and refreshes when visible again', async () => {
		const value = mount(shallowRef<User | null>(user()));
		await vi.advanceTimersByTimeAsync(100);
		Object.defineProperty(document, 'hidden', { configurable: true, value: true });
		await vi.advanceTimersByTimeAsync(120_000);
		expect(value()).toBeNull();
		expect(misskeyApi).toHaveBeenCalledTimes(1);
		Object.defineProperty(document, 'hidden', { configurable: true, value: false });
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(100);
		expect(value()).toEqual(track);
		expect(misskeyApi).toHaveBeenCalledTimes(2);
	});
});
