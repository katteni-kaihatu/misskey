/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, afterEach, describe, expect, test, vi } from 'vitest';
import { Redis } from 'ioredis';
import type { DataSource } from 'typeorm';
import { NowPlayingReactionService, NowPlayingReactionError } from '@/core/NowPlayingReactionService.js';
import type { Config } from '@/config.js';
import type { GridspaceNowPlayingService } from '@/core/gridspace/GridspaceNowPlayingService.js';
import type { MusicHistoryService } from '@/core/MusicHistoryService.js';
import type { NotificationService } from '@/core/NotificationService.js';
import ListeningEndpoint from '@/server/api/endpoints/users/listening.js';
import ReactEndpoint from '@/server/api/endpoints/users/listening/react.js';
import type { MiLocalUser } from '@/models/User.js';

const song = { title: 'Song', artist: 'Artist', album: null, imageUrl: null, url: 'https://www.last.fm/music/Artist/_/Song' };
const viewer = { id: 'reactor' } as MiLocalUser;
const ids: string[] = [];
let redis: Redis;

beforeAll(async () => { redis = new Redis({ host: '127.0.0.1', port: Number(process.env.TEST_REDIS_PORT ?? 56312), lazyConnect: true }); await redis.connect(); });
afterEach(async () => {
	for (const id of ids.splice(0)) {
		const keys = await redis.keys(`now-playing:*:${id}*`);
		if (keys.length) await redis.del(...keys);
	}
});
afterAll(async () => { await redis.quit(); });

function setup() {
	const id = `reacttest${randomUUID().replaceAll('-', '')}`; ids.push(id);
	const user = { id, username: 'alice', host: null };
	const tracks = vi.fn().mockResolvedValue([{ userId: id, track: song }]);
	const normalizeReaction = vi.fn(async (value: string) => value);
	const notification = vi.fn().mockResolvedValue(undefined);
	const findOneBy = vi.fn().mockResolvedValue(user);
	const repo = { findOneBy, findOneByOrFail: vi.fn().mockResolvedValue({ username: 'bob', name: '<actor>' }) };
	const music = { tracks } as unknown as GridspaceNowPlayingService;
	const service = new NowPlayingReactionService(redis, { getRepository: () => repo } as unknown as DataSource,
		{ url: 'https://misskey.test' } as Config, music, { normalizeReaction } as unknown as MusicHistoryService,
		{ createMusicHistoryReactionNotificationOnce: notification } as unknown as NotificationService);
	return { id, service, tracks, normalizeReaction, notification, findOneBy };
}

describe('Live playback reactions', () => {
	test('keeps concurrent reactions idempotent, toggles counts, and does not record listening history', async () => {
		const s = setup(); const state = await s.service.state(s.id, song, viewer.id);
		await Promise.all(Array.from({ length: 3 }, () => s.service.react(s.id, state.listeningId, viewer, '🎵')));
		expect(await s.service.state(s.id, song, viewer.id)).toMatchObject({ reactions: { '🎵': 1 }, myReaction: '🎵' });
		expect(s.notification).toHaveBeenCalledTimes(3);
		expect(s.notification.mock.calls[0][3].customBody).toContain('＜actor＞');
		expect(s.notification.mock.calls[0][3].customBody).not.toContain('/music-history');
		expect(await s.service.react(s.id, state.listeningId, viewer, null)).toEqual({ reactions: {}, myReaction: null });
		expect(s.notification).toHaveBeenCalledTimes(3);
	});

	test('retries notification delivery after the reaction was committed, without duplicating the reaction', async () => {
		const s = setup(); const state = await s.service.state(s.id, song);
		s.notification.mockRejectedValueOnce(new Error('temporary notification failure'));
		await expect(s.service.react(s.id, state.listeningId, viewer, '🎵')).rejects.toThrow('temporary');
		expect(await s.service.react(s.id, state.listeningId, viewer, '🎵')).toEqual({ reactions: { '🎵': 1 }, myReaction: '🎵' });
		expect(s.notification).toHaveBeenCalledTimes(2);
		expect(s.notification.mock.calls[0].slice(0, 3)).toEqual(s.notification.mock.calls[1].slice(0, 3));
	});

	test('keeps a playback stable across refreshes but rejects a picker for the previous song', async () => {
		const s = setup(); const state = await s.service.state(s.id, song);
		expect((await s.service.state(s.id, song)).listeningId).toBe(state.listeningId);
		s.tracks.mockResolvedValue([{ userId: s.id, track: { ...song, title: 'Next' } }]);
		await expect(s.service.react(s.id, state.listeningId, viewer, '🎵')).rejects.toBeInstanceOf(NowPlayingReactionError);
		expect(s.notification).not.toHaveBeenCalled();
	});

	test('rejects unavailable or hidden playback and remote targets', async () => {
		const s = setup(); const state = await s.service.state(s.id, song);
		s.tracks.mockResolvedValue([{ userId: s.id, track: null }]);
		await expect(s.service.react(s.id, state.listeningId, viewer, '🎵')).rejects.toBeInstanceOf(NowPlayingReactionError);
		s.findOneBy.mockResolvedValue({ id: s.id, host: 'remote.test' });
		await expect(s.service.react(s.id, state.listeningId, viewer, '🎵')).rejects.toBeInstanceOf(NowPlayingReactionError);
		expect(s.normalizeReaction).not.toHaveBeenCalled();
	});

	test('expires the live target and never carries a previous playback reaction into a new one', async () => {
		const s = setup(); const state = await s.service.state(s.id, song);
		await s.service.react(s.id, state.listeningId, viewer, '🎵');
		await redis.del(`now-playing:session:${s.id}`);
		const next = await s.service.state(s.id, song, viewer.id);
		expect(next.listeningId).not.toBe(state.listeningId); expect(next.reactions).toEqual({});
		await expect(s.service.react(s.id, state.listeningId, viewer, '🎵')).rejects.toBeInstanceOf(NowPlayingReactionError);
	});

	test('returns local reactions with discovery and leaves peer playback read-only', async () => {
		const s = setup();
		const listening = vi.fn().mockResolvedValue([{ user: { id: s.id, host: null }, track: song }, { user: { id: 'gridspace:peer', host: 'peer.test' }, track: song }]);
		const endpoint = new ListeningEndpoint({ listening } as unknown as GridspaceNowPlayingService, s.service);
		const result = await endpoint.exec({ limit: 10 }, viewer, null);
		expect(result[0].listeningId).toEqual(expect.any(String));
		expect(result[1]).toMatchObject({ listeningId: null, reactions: {}, myReaction: null });
	});

	test('validates target IDs and maps stale playback errors through the API contract', async () => {
		const s = setup(); const endpoint = new ReactEndpoint(s.service);
		await expect(endpoint.exec({ userId: s.id, listeningId: 'invalid', reaction: '🎵' }, viewer, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
		s.tracks.mockResolvedValue([]);
		await expect(endpoint.exec({ userId: s.id, listeningId: randomUUID(), reaction: '🎵' }, viewer, null)).rejects.toMatchObject({ code: 'NOW_PLAYING_CHANGED' });
	});
});
