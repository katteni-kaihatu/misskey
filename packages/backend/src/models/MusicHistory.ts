/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { id } from './util/id.js';
import { MiUser } from './User.js';
import type { NowPlayingTrack } from '@/core/NowPlayingService.js';

export type MusicHistoryVisibility = 'off' | 'public' | 'followers';

@Entity('music_history_setting')
export class MiMusicHistorySetting {
	@PrimaryColumn(id())
	public userId: string;

	@ManyToOne(() => MiUser, { onDelete: 'CASCADE' })
	@JoinColumn()
	public user: MiUser;

	@Column('varchar', { length: 16, default: 'off' })
	public visibility: MusicHistoryVisibility;

	@Column('uuid')
	public generation: string;

	@Index()
	@Column('timestamptz', { nullable: true })
	public lastPolledAt: Date | null;

	@Column('varchar', { length: 64, nullable: true })
	public lastTrackKey: string | null;
}

@Entity('music_history_entry')
@Index(['userId', 'id'])
export class MiMusicHistoryEntry {
	@PrimaryColumn(id())
	public id: string;

	@Column(id())
	public userId: string;

	@ManyToOne(() => MiUser, { onDelete: 'CASCADE' })
	@JoinColumn()
	public user: MiUser;

	@Column('timestamptz')
	public playedAt: Date;

	@Column('jsonb')
	public track: NowPlayingTrack;

	@Column('varchar', { length: 16 })
	public visibility: Exclude<MusicHistoryVisibility, 'off'>;
}

@Entity('music_history_reaction')
@Index(['entryId', 'userId'], { unique: true })
export class MiMusicHistoryReaction {
	@PrimaryColumn(id())
	public id: string;

	@Index()
	@Column(id())
	public userId: string;

	@ManyToOne(() => MiUser, { onDelete: 'CASCADE' })
	@JoinColumn()
	public user: MiUser;

	@Column(id())
	public entryId: string;

	@ManyToOne(() => MiMusicHistoryEntry, { onDelete: 'CASCADE' })
	@JoinColumn()
	public entry: MiMusicHistoryEntry;

	@Column('varchar', { length: 128 })
	public reaction: string;
}
