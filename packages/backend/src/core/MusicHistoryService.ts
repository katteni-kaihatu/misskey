/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { MiUser } from '@/models/User.js';
import { MiMusicHistorySetting, MiMusicHistoryEntry, MiMusicHistoryReaction } from '@/models/MusicHistory.js';
import type { MusicHistoryVisibility } from '@/models/MusicHistory.js';
import { NowPlayingService } from '@/core/NowPlayingService.js';
import type { NowPlayingTrack } from '@/core/NowPlayingService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { IdService } from '@/core/IdService.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { RoleService } from '@/core/RoleService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { emojiRegex } from '@/misc/emoji-regex.js';

export class MusicHistoryError extends Error {
	constructor(public reason: 'notFound' | 'noLastFm' | 'invalidReaction') { super(reason); }
}

type Viewer = { id: string };
type FeedOptions = { mode: 'global' | 'following'; limit: number; untilId?: string; sinceId?: string };

@Injectable()
export class MusicHistoryService {
	constructor(
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.config) private config: Config,
		private playback: NowPlayingService,
		private users: UserEntityService,
		private ids: IdService,
		private emojis: CustomEmojiService,
		private roles: RoleService,
		private notifications: NotificationService,
	) {}

	public async settings(userId: string) {
		const [user, setting] = await Promise.all([
			this.db.getRepository(MiUser).findOneByOrFail({ id: userId }),
			this.db.getRepository(MiMusicHistorySetting).findOneBy({ userId }),
		]);
		return { visibility: setting?.visibility ?? 'off' as MusicHistoryVisibility, lastFmConfigured: user.lastFmUsername !== null };
	}

	public async setVisibility(userId: string, visibility: MusicHistoryVisibility) {
		await this.db.transaction(async manager => {
			const user = await manager.getRepository(MiUser).findOneByOrFail({ id: userId });
			if (visibility !== 'off' && !user.lastFmUsername) throw new MusicHistoryError('noLastFm');
			// Serialise changes even before a settings row exists.
			await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`music-history-setting:${userId}`]);
			const repo = manager.getRepository(MiMusicHistorySetting);
			const previous = await repo.findOneBy({ userId });
			if (previous?.visibility === visibility) return;
			await repo.save({ userId, visibility, generation: randomUUID(), lastPolledAt: null, lastTrackKey: null });
		});
		return this.settings(userId);
	}

	/** Fair, bounded background polling; recording never depends on somebody opening a widget. */
	public async poll(): Promise<void> {
		const selected = await this.db.getRepository(MiMusicHistorySetting).createQueryBuilder('setting')
			.innerJoinAndSelect('setting.user', 'user')
			.where("setting.visibility != 'off' AND user.host IS NULL AND user.lastFmUsername IS NOT NULL")
			.andWhere('user.isDeleted = FALSE AND user.isSuspended = FALSE')
			.orderBy('setting.lastPolledAt', 'ASC', 'NULLS FIRST').addOrderBy('setting.userId', 'ASC').limit(20).getMany();
		await Promise.all(selected.map(async snapshot => {
			await this.db.getRepository(MiMusicHistorySetting).update({ userId: snapshot.userId, generation: snapshot.generation }, { lastPolledAt: new Date() });
			const track = await this.playback.getTrack(snapshot.user.lastFmUsername!);
			await this.record(snapshot.userId, snapshot.generation, snapshot.user.lastFmUsername!, track);
		}));
	}

	public async record(userId: string, generation: string, username: string, track: NowPlayingTrack | null): Promise<void> {
		await this.db.transaction(async manager => {
			const setting = await manager.getRepository(MiMusicHistorySetting).findOne({ where: { userId }, lock: { mode: 'pessimistic_write' } });
			const user = await manager.getRepository(MiUser).findOneBy({ id: userId });
			if (!setting || setting.visibility === 'off' || setting.generation !== generation || !user || user.host !== null ||
				user.isDeleted || user.isSuspended || user.lastFmUsername !== username) return;
			const key = track ? createHash('sha256').update(JSON.stringify([track.artist, track.title])).digest('hex') : null;
			if (setting.lastTrackKey === key) return;
			await manager.getRepository(MiMusicHistorySetting).update({ userId }, { lastTrackKey: key });
			if (!track) return;
			await manager.getRepository(MiMusicHistoryEntry).insert({
				id: this.ids.gen(), userId, playedAt: new Date(), track, visibility: setting.visibility,
			});
		});
	}

	private visible(manager: EntityManager, viewer: Viewer) {
		return manager.getRepository(MiMusicHistoryEntry).createQueryBuilder('entry')
			.innerJoinAndSelect('entry.user', 'user')
			.innerJoin(MiMusicHistorySetting, 'setting', 'setting."userId" = entry."userId"')
			.where("setting.visibility != 'off' AND user.host IS NULL AND user.isDeleted = FALSE AND user.isSuspended = FALSE")
			.andWhere(`(entry."userId" = :viewer OR ((entry.visibility = 'public' AND setting.visibility = 'public') OR
				EXISTS (SELECT 1 FROM following f WHERE f."followerId" = :viewer AND f."followeeId" = entry."userId")))`, { viewer: viewer.id })
			.andWhere(`NOT EXISTS (SELECT 1 FROM blocking b WHERE
				(b."blockerId" = :viewer AND b."blockeeId" = entry."userId") OR (b."blockeeId" = :viewer AND b."blockerId" = entry."userId"))`)
			.andWhere(`NOT EXISTS (SELECT 1 FROM muting m WHERE m."muterId" = :viewer AND m."muteeId" = entry."userId"
				AND (m."expiresAt" IS NULL OR m."expiresAt" > CURRENT_TIMESTAMP))`);
	}

	public async list(viewer: Viewer, options: FeedOptions) {
		const query = this.visible(this.db.manager, viewer).orderBy('entry.id', 'DESC').limit(options.limit);
		if (options.mode === 'following') query.andWhere(`(entry."userId" = :viewer OR EXISTS
			(SELECT 1 FROM following f WHERE f."followerId" = :viewer AND f."followeeId" = entry."userId"))`);
		else query.andWhere('(user.isExplorable = TRUE OR entry."userId" = :viewer)');
		if (options.untilId) query.andWhere('entry.id < :untilId', { untilId: options.untilId });
		if (options.sinceId) query.andWhere('entry.id > :sinceId', { sinceId: options.sinceId });
		return this.pack(await query.getMany(), viewer);
	}

	public async show(entryId: string, viewer: Viewer) {
		const row = await this.visible(this.db.manager, viewer).andWhere('entry.id = :entryId', { entryId }).getOne();
		if (!row) throw new MusicHistoryError('notFound');
		return (await this.pack([row], viewer))[0];
	}

	private async pack(rows: MiMusicHistoryEntry[], viewer: Viewer) {
		if (!rows.length) return [];
		const ids = rows.map(row => row.id);
		const [counts, mine] = await Promise.all([
			this.db.getRepository(MiMusicHistoryReaction).createQueryBuilder('reaction')
				.select('reaction.entryId', 'entryId').addSelect('reaction.reaction', 'reaction').addSelect('COUNT(*)::int', 'count')
				.where('reaction.entryId IN (:...ids)', { ids }).groupBy('reaction.entryId').addGroupBy('reaction.reaction')
				.getRawMany<{ entryId: string; reaction: string; count: number }>(),
			this.db.getRepository(MiMusicHistoryReaction).findBy({ entryId: In(ids), userId: viewer.id }),
		]);
		return Promise.all(rows.map(async row => ({
			id: row.id, playedAt: row.playedAt.toISOString(), track: row.track, visibility: row.visibility,
			user: await this.users.pack(row.user, viewer, { schema: 'UserLite' }),
			reactions: Object.fromEntries(counts.filter(value => value.entryId === row.id).map(value => [value.reaction, Number(value.count)])),
			myReaction: mine.find(value => value.entryId === row.id)?.reaction ?? null,
		})));
	}

	private async normalizeReaction(value: string, userId: string): Promise<string> {
		const name = /^:([a-zA-Z0-9_+-]+)(?:@\.)?:$/.exec(value)?.[1];
		if (name) {
			const emoji = (await this.emojis.localEmojisCache.fetch()).get(name);
			if (!emoji || (emoji.roleIdsThatCanBeUsedThisEmojiAsReaction.length &&
				!(await this.roles.getUserRoles(userId)).some(role => emoji.roleIdsThatCanBeUsedThisEmojiAsReaction.includes(role.id)))) throw new MusicHistoryError('invalidReaction');
			return `:${name}:`;
		}
		const unicode = value.match(emojiRegex)?.[0];
		if (!unicode) throw new MusicHistoryError('invalidReaction');
		return unicode.includes('\u200d') ? unicode : unicode.replace(/\ufe0f/g, '');
	}

	public async react(entryId: string, viewer: Viewer, value: string | null): Promise<void> {
		const reaction = value === null ? null : await this.normalizeReaction(value, viewer.id);
		const added = await this.db.transaction(async manager => {
			const entry = await this.visible(manager, viewer).andWhere('entry.id = :entryId', { entryId })
				.setLock('pessimistic_write', undefined, ['entry']).getOne();
			if (!entry) throw new MusicHistoryError('notFound');
			const repo = manager.getRepository(MiMusicHistoryReaction);
			const previous = await repo.findOneBy({ entryId, userId: viewer.id });
			if (reaction === null) { if (previous) await repo.delete(previous.id); return null; }
			if (previous) { if (previous.reaction !== reaction) await repo.update(previous.id, { reaction }); return entry; }
			await repo.insert({ id: this.ids.gen(), entryId, userId: viewer.id, reaction });
			return entry;
		});
		if (added && reaction && added.userId !== viewer.id) {
			const actor = await this.db.getRepository(MiUser).findOneByOrFail({ id: viewer.id });
			const text = `${actor.name ?? actor.username}\n${added.track.title} — ${added.track.artist}`.replaceAll('<', '＜').replaceAll('>', '＞');
			await this.notifications.createMusicHistoryReactionNotificationOnce(added.userId, viewer.id, entryId, {
				customHeader: 'Last.fm', customBody: `${reaction}\n<plain>${text}</plain>\n${this.config.url}/music-history?entry=${entryId}`,
				customIcon: null, appAccessTokenId: null,
			});
		}
	}

	public async delete(entryId: string, viewer: Viewer): Promise<void> {
		const result = await this.db.getRepository(MiMusicHistoryEntry).delete({ id: entryId, userId: viewer.id });
		if (!result.affected) throw new MusicHistoryError('notFound');
	}
}
