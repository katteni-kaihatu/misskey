/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { DataSource } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { MiUser } from '@/models/User.js';
import { GridspaceNowPlayingService } from '@/core/gridspace/GridspaceNowPlayingService.js';
import type { NowPlayingTrack } from '@/core/NowPlayingService.js';
import { MusicHistoryService } from '@/core/MusicHistoryService.js';
import { NotificationService } from '@/core/NotificationService.js';

const SESSION_SECONDS = 90;
const REACTION_SECONDS = 300;
export const observeListeningScript = `
local old = redis.call('GET', KEYS[1])
if not old or string.sub(old, 1, 64) ~= ARGV[1] then old = ARGV[1] .. ':' .. ARGV[2] end
redis.call('SET', KEYS[1], old, 'EX', ARGV[3])
return string.sub(old, 66)
`;
export const reactListeningScript = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
local old = redis.call('HGET', KEYS[2], ARGV[2])
if ARGV[3] == '' then redis.call('HDEL', KEYS[2], ARGV[2])
else redis.call('HSET', KEYS[2], ARGV[2], ARGV[3]) end
redis.call('EXPIRE', KEYS[2], ARGV[4])
if old == ARGV[3] or (not old and ARGV[3] == '') then return 0 end
return 1
`;

export class NowPlayingReactionError extends Error {}

/** Reactions belong to a live playback, not to the opt-in listening history. */
@Injectable()
export class NowPlayingReactionService {
	constructor(
		@Inject(DI.redis) private redis: Redis,
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.config) private config: Config,
		private music: GridspaceNowPlayingService,
		private history: MusicHistoryService,
		private notifications: NotificationService,
	) {}

	private signature(track: NowPlayingTrack): string {
		return createHash('sha256').update(JSON.stringify([track.artist, track.title])).digest('hex');
	}

	private key(userId: string): string { return `now-playing:session:${userId}`; }
	private reactionsKey(userId: string, id: string): string { return `now-playing:reactions:${userId}:${id}`; }

	public async state(userId: string, track: NowPlayingTrack, viewerId?: string) {
		const listeningId = await this.redis.eval(observeListeningScript, 1, this.key(userId), this.signature(track), randomUUID(), SESSION_SECONDS) as string;
		return { listeningId, ...await this.counts(userId, listeningId, viewerId) };
	}

	private async counts(userId: string, listeningId: string, viewerId?: string) {
		const key = this.reactionsKey(userId, listeningId);
		const values = await this.redis.hgetall(key);
		if (Object.keys(values).length) await this.redis.expire(key, REACTION_SECONDS);
		const reactions: Record<string, number> = {};
		for (const value of Object.values(values)) reactions[value] = (reactions[value] ?? 0) + 1;
		return { reactions, myReaction: viewerId ? values[viewerId] ?? null : null };
	}

	public async react(userId: string, listeningId: string, viewer: { id: string }, value: string | null) {
		const user = await this.db.getRepository(MiUser).findOneBy({ id: userId });
		if (!user || user.host !== null) throw new NowPlayingReactionError();
		const [playback] = await this.music.tracks([userId], viewer);
		if (!playback?.track) throw new NowPlayingReactionError();
		const track = playback.track;
		const current = await this.state(userId, track, viewer.id);
		if (current.listeningId !== listeningId) throw new NowPlayingReactionError();
		const reaction = value === null ? null : await this.history.normalizeReaction(value, viewer.id);
		const changed = Number(await this.redis.eval(reactListeningScript, 2, this.key(userId), this.reactionsKey(userId, listeningId),
			`${this.signature(track)}:${listeningId}`, viewer.id, reaction ?? '', REACTION_SECONDS));
		if (changed < 0) throw new NowPlayingReactionError();
		// The notification has its own once receipt. Retry delivery even when the
		// reaction was already committed before a temporary notification failure.
		if (reaction && userId !== viewer.id) {
			const actor = await this.db.getRepository(MiUser).findOneByOrFail({ id: viewer.id });
			const text = `${actor.name ?? actor.username}\n${track.title} — ${track.artist}`.replaceAll('<', '＜').replaceAll('>', '＞');
			await this.notifications.createMusicHistoryReactionNotificationOnce(userId, viewer.id, `now-playing:${userId}:${listeningId}`, {
				customHeader: 'Last.fm', customBody: `${reaction}\n<plain>${text}</plain>\n${this.config.url}/@${user.username}`,
				customIcon: null, appAccessTokenId: null,
			});
		}
		return this.counts(userId, listeningId, viewer.id);
	}
}
