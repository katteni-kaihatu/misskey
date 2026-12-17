/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import type { Board } from '@/core/irodori-game.js';

@Entity('irodori_round')
@Index('IDX_irodori_user_day', ['userId', 'day'], { unique: true })
@Index('IDX_irodori_wallet_day', ['walletId', 'day'], { unique: true })
@Index('IDX_irodori_auth_day', ['authId', 'day'], { unique: true })
@Index('IDX_irodori_open', ['day'], { where: 'NOT finished OR pending' })
export class MiIrodoriRound {
	@PrimaryColumn('uuid', { primaryKeyConstraintName: 'PK_irodori_round' })
	public id: string;

	@Column('varchar', { length: 32 })
	public userId: string;

	@Column('varchar', { length: 128, nullable: true })
	public authId: string | null;

	@Column('varchar', { length: 128, nullable: true })
	public walletId: string | null;

	@Column('date')
	public day: string;

	@Column('jsonb')
	public board: Board;

	@Column('boolean', { default: false })
	public finished: boolean;

	@Column('boolean', { default: false })
	public pending: boolean;

	@Column('integer', { nullable: true })
	public receipt: number | null;
}
