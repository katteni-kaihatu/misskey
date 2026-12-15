/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('kana_round')
@Index('IDX_kana_user_puzzle', ['userId', 'day', 'afternoon'], { unique: true })
@Index('IDX_kana_auth_puzzle', ['authId', 'day', 'afternoon'], { unique: true })
@Index('IDX_kana_wallet_puzzle', ['walletId', 'day', 'afternoon'], { unique: true })
@Index('IDX_kana_pending', ['pending'], { where: '"pending" = true' })
export class MiKanaRound {
	@PrimaryColumn('uuid', { primaryKeyConstraintName: 'PK_kana_round' })
	public id: string;

	@Column('varchar', { length: 32 })
	public userId: string;

	@Column('varchar', { length: 128, nullable: true })
	public authId: string | null;

	@Column('varchar', { length: 128, nullable: true })
	public walletId: string | null;

	@Column('date')
	public day: string;

	@Column('boolean', { default: false })
	public afternoon: boolean;

	@Column('varchar', { length: 5 })
	public answer: string;

	@Column('jsonb', { default: [] })
	public guesses: string[];

	@Column('boolean', { default: false })
	public pending: boolean;

	@Column('integer', { nullable: true })
	public receipt: number | null;
}
