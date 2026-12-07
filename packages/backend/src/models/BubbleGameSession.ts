/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('bubble_game_session')
@Index('IDX_bubble_game_session_active_user', ['userId'], { unique: true, where: '"active" = true' })
export class MiBubbleGameSession {
	@PrimaryColumn('uuid', { primaryKeyConstraintName: 'PK_bubble_game_session' })
	public id: string;

	@Column('varchar', { length: 32 })
	public userId: string;

	@Column('boolean', { default: true })
	public active: boolean;

	@Column('timestamp with time zone', { default: () => 'CURRENT_TIMESTAMP' })
	public createdAt: Date;

	@Column('timestamp with time zone', { default: () => 'CURRENT_TIMESTAMP' })
	public updatedAt: Date;

	@Column('jsonb', { default: {} })
	public data: Record<string, unknown>;
}
