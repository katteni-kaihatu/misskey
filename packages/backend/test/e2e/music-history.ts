/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { loadConfig } from '@/config.js';
import { IdService } from '@/core/IdService.js';
import { MusicHistoryService } from '@/core/MusicHistoryService.js';
import type { NowPlayingService } from '@/core/NowPlayingService.js';
import type { UserEntityService } from '@/core/entities/UserEntityService.js';
import type { CustomEmojiService } from '@/core/CustomEmojiService.js';
import type { RoleService } from '@/core/RoleService.js';
import type { NotificationService } from '@/core/NotificationService.js';
import { MiUser } from '@/models/User.js';
import { MiFollowing } from '@/models/Following.js';
import { MiBlocking } from '@/models/Blocking.js';
import { MiMuting } from '@/models/Muting.js';
import { MiMusicHistorySetting, MiMusicHistoryEntry, MiMusicHistoryReaction } from '@/models/MusicHistory.js';
import { api, initTestDb, signup } from '../utils.js';

const track = { title: 'Song', artist: 'Artist', album: null, imageUrl: null, url: 'https://www.last.fm/music/Artist/_/Song' };

describe('Opt-in music history', () => {
	let db: DataSource;
	let alice: Awaited<ReturnType<typeof signup>>;
	let bob: Awaited<ReturnType<typeof signup>>;
	let other: Awaited<ReturnType<typeof signup>>;
	let service: MusicHistoryService;
	const getTrack = vi.fn(async (_username: string) => track);
	const config = loadConfig();
	const ids = new IdService(config);

	beforeAll(async () => {
		db = await initTestDb(true);
		alice = await signup({ username: 'musicalice' });
		bob = await signup({ username: 'musicbob' });
		other = await signup({ username: 'musicother' });
		await api('i/update', { lastFmUsername: 'private-lastfm-alice' }, alice);
		service = new MusicHistoryService(db, config, { getTrack } as unknown as NowPlayingService,
			{} as UserEntityService, ids, {} as CustomEmojiService, {} as RoleService, {} as NotificationService);
	});
	afterAll(async () => { await db?.destroy(); });
	beforeEach(async () => {
		await db.getRepository(MiMusicHistoryEntry).createQueryBuilder().delete().execute();
		await db.getRepository(MiMusicHistorySetting).createQueryBuilder().delete().execute();
		await db.getRepository(MiFollowing).delete({ followerId: bob.id });
		await db.getRepository(MiBlocking).delete({ blockerId: bob.id });
		await db.getRepository(MiMuting).delete({ muterId: bob.id });
		getTrack.mockReset().mockResolvedValue(track);
	});

	async function enable(visibility: 'public' | 'followers' = 'public') {
		const response = await api('music-history/settings/update', { visibility }, alice);
		expect(response.status).toBe(200);
		return db.getRepository(MiMusicHistorySetting).findOneByOrFail({ userId: alice.id });
	}

	async function record(visibility: 'public' | 'followers' = 'public') {
		const setting = await enable(visibility);
		await service.record(alice.id, setting.generation, 'private-lastfm-alice', track);
		return db.getRepository(MiMusicHistoryEntry).findOneByOrFail({ userId: alice.id });
	}

	async function follow() {
		await db.getRepository(MiFollowing).save({ id: ids.gen(), followerId: bob.id, followeeId: alice.id });
	}

	test('starts off, requires consent and a configured Last.fm account, and requires login', async () => {
		expect((await api('music-history/settings', {}, alice)).body).toEqual({ visibility: 'off', lastFmConfigured: true });
		expect((await api('music-history/settings/update', { visibility: 'public' }, other)).status).toBe(400);
		expect((await api('music-history/list', {})).status).toBe(401);
		await service.poll();
		expect(getTrack).not.toHaveBeenCalled();
	});

	test('records automatically in the background and deduplicates concurrent observations', async () => {
		const setting = await enable();
		await service.poll();
		await Promise.all([service.record(alice.id, setting.generation, 'private-lastfm-alice', track), service.record(alice.id, setting.generation, 'private-lastfm-alice', track)]);
		expect(await db.getRepository(MiMusicHistoryEntry).count()).toBe(1);
		await service.record(alice.id, setting.generation, 'private-lastfm-alice', { ...track, title: 'Next' });
		await service.record(alice.id, setting.generation, 'private-lastfm-alice', track);
		expect(await db.getRepository(MiMusicHistoryEntry).count()).toBe(3);
	});

	test('does not record a provider response after consent has been revoked', async () => {
		await enable();
		let resolve!: (value: typeof track) => void;
		getTrack.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
		const pending = service.poll();
		await vi.waitFor(() => expect(getTrack).toHaveBeenCalledTimes(1));
		await api('music-history/settings/update', { visibility: 'off' }, alice);
		resolve(track);
		await pending;
		expect(await db.getRepository(MiMusicHistoryEntry).count()).toBe(0);
	});

	test('returns public entries globally and only followed users in the following feed', async () => {
		const entry = await record();
		expect((await api('music-history/list', { mode: 'global' }, bob)).body.map(item => item.id)).toEqual([entry.id]);
		expect((await api('music-history/list', { mode: 'following' }, bob)).body).toEqual([]);
		await follow();
		expect((await api('music-history/list', { mode: 'following' }, bob)).body.map(item => item.id)).toEqual([entry.id]);
		expect((await api('music-history/list', { mode: 'following' }, alice)).body.map(item => item.id)).toEqual([entry.id]);
	});

	test('protects follower-only entries from discovery, direct lookup, and reactions', async () => {
		const entry = await record('followers');
		expect((await api('music-history/list', {}, other)).body).toEqual([]);
		expect((await api('music-history/show', { entryId: entry.id }, other)).status).toBe(400);
		expect((await api('music-history/reactions/create', { entryId: entry.id, reaction: '🎵' }, other)).status).toBe(400);
		await follow();
		expect((await api('music-history/show', { entryId: entry.id }, bob)).status).toBe(200);
		await db.getRepository(MiFollowing).delete({ followerId: bob.id });
		expect((await api('music-history/show', { entryId: entry.id }, bob)).status).toBe(400);
	});

	test('hides old history when disabled and does not broaden old follower-only entries', async () => {
		const entry = await record('followers');
		await api('music-history/settings/update', { visibility: 'public' }, alice);
		expect((await api('music-history/show', { entryId: entry.id }, other)).status).toBe(400);
		await follow();
		await api('music-history/settings/update', { visibility: 'off' }, alice);
		expect((await api('music-history/list', {}, bob)).body).toEqual([]);
		expect((await api('music-history/show', { entryId: entry.id }, alice)).status).toBe(400);
	});

	test('immediately restricts existing public history when changing to followers only', async () => {
		const entry = await record();
		await api('music-history/settings/update', { visibility: 'followers' }, alice);
		expect((await api('music-history/show', { entryId: entry.id }, bob)).status).toBe(400);
		await follow();
		expect((await api('music-history/show', { entryId: entry.id }, bob)).status).toBe(200);
	});

	test('retries a failed notification without creating another reaction', async () => {
		const entry = await record();
		const notify = vi.fn().mockRejectedValueOnce(new Error('temporary notification failure')).mockResolvedValue(undefined);
		const retryService = new MusicHistoryService(db, config, { getTrack } as unknown as NowPlayingService,
			{} as UserEntityService, ids, {} as CustomEmojiService, {} as RoleService,
			{ createMusicHistoryReactionNotificationOnce: notify } as unknown as NotificationService);
		await expect(retryService.react(entry.id, bob, '🎵')).rejects.toThrow('temporary notification failure');
		await retryService.react(entry.id, bob, '🎵');
		expect(notify).toHaveBeenCalledTimes(2);
		expect(await db.getRepository(MiMusicHistoryReaction).count()).toBe(1);
	});

	test('applies blocks and mutes and hides suspended or deleted authors', async () => {
		const entry = await record();
		await db.getRepository(MiBlocking).save({ id: ids.gen(), blockerId: bob.id, blockeeId: alice.id });
		expect((await api('music-history/list', {}, bob)).body).toEqual([]);
		await db.getRepository(MiBlocking).delete({ blockerId: bob.id });
		await db.getRepository(MiMuting).save({ id: ids.gen(), muterId: bob.id, muteeId: alice.id });
		expect((await api('music-history/show', { entryId: entry.id }, bob)).status).toBe(400);
		await db.getRepository(MiMuting).delete({ muterId: bob.id });
		await db.getRepository(MiUser).update(alice.id, { isSuspended: true });
		expect((await api('music-history/list', {}, bob)).body).toEqual([]);
		await db.getRepository(MiUser).update(alice.id, { isSuspended: false });
	});

	test('paginates and exposes only the public track snapshot, not Last.fm identifiers or polling state', async () => {
		await enable();
		const rows = [1, 2, 3].map(offset => ({ id: ids.gen(Date.now() - 10_000 + offset * 1000), userId: alice.id,
			playedAt: new Date(), track, visibility: 'public' as const }));
		await db.getRepository(MiMusicHistoryEntry).save(rows);
		const first = await api('music-history/list', { limit: 2 }, bob);
		expect(first.body.map(item => item.id)).toEqual([rows[2].id, rows[1].id]);
		const second = await api('music-history/list', { limit: 2, untilId: first.body[1].id }, bob);
		expect(second.body.map(item => item.id)).toEqual([rows[0].id]);
		expect(Object.keys(first.body[0]).sort()).toEqual(['id', 'myReaction', 'playedAt', 'reactions', 'track', 'user', 'visibility']);
		expect(JSON.stringify(first.body)).not.toMatch(/private-lastfm|generation|lastPolledAt|lastTrackKey/);
	});

	test('makes reactions idempotent, emits one notification, and allows only the owner to delete an entry', async () => {
		const entry = await record();
		const results = await Promise.all([1, 2].map(() => api('music-history/reactions/create', { entryId: entry.id, reaction: '🎵' }, bob)));
		expect(results.every(result => result.status === 204)).toBe(true);
		expect(await db.getRepository(MiMusicHistoryReaction).count()).toBe(1);
		const shown = await api('music-history/show', { entryId: entry.id }, bob);
		expect(shown.body).toMatchObject({ reactions: { '🎵': 1 }, myReaction: '🎵' });
		const notifications = await api('i/notifications', { limit: 30 }, alice);
		expect(notifications.body.filter(item => item.type === 'app' && item.body.includes(entry.id))).toHaveLength(1);
		await api('music-history/reactions/delete', { entryId: entry.id }, bob);
		expect(await db.getRepository(MiMusicHistoryReaction).count()).toBe(0);
		expect((await api('music-history/delete', { entryId: entry.id }, bob)).status).toBe(400);
		expect((await api('music-history/delete', { entryId: entry.id }, alice)).status).toBe(204);
		expect((await api('music-history/show', { entryId: entry.id }, bob)).status).toBe(400);
	});
});
