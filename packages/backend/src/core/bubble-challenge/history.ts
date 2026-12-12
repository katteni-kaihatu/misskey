/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { DataSource } from 'typeorm';
import { MiBubbleGameSession } from '@/models/BubbleGameSession.js';
import type { ChallengeGameMode } from './contracts.js';

type HistoryRow = { id: string; userId: string; stake: unknown; earned: unknown };

/** Project only public result fields; session data also contains bank credentials and replay inputs. */
export async function recentChallengeResults(db: DataSource, gameMode: ChallengeGameMode) {
	const rows = await db.getRepository(MiBubbleGameSession).createQueryBuilder('session')
		.select('session.id', 'id')
		.addSelect('session.userId', 'userId')
		.addSelect("session.data -> 'stake'", 'stake')
		.addSelect("COALESCE(session.data -> 'settlement' -> 'amount', session.data -> 'snapshot' -> 'earned')", 'earned')
		.innerJoin('user', 'player', 'player.id = session.userId')
		.where('session.active = false')
		.andWhere("session.data ->> 'phase' = 'settled'")
		.andWhere("session.data -> 'flight' IS NULL")
		.andWhere("COALESCE(session.data ->> 'gameMode', 'normal') = :gameMode", { gameMode })
		.andWhere('player.isSuspended = false')
		.andWhere('player.isDeleted = false')
		.orderBy('session.updatedAt', 'DESC')
		.addOrderBy('session.id', 'DESC')
		.limit(10)
		.getRawMany<HistoryRow>();
	return rows.flatMap(row => {
		if (typeof row.stake !== 'number' || !Number.isSafeInteger(row.stake) || row.stake <= 0 ||
			typeof row.earned !== 'number' || !Number.isFinite(row.earned) || row.earned < 0 || row.earned > Number.MAX_SAFE_INTEGER) return [];
		return [{ id: row.id, userId: row.userId, stake: row.stake, earned: row.earned, net: row.earned - row.stake }];
	});
}

type FlightHistoryRow = HistoryRow & { score: unknown; level: unknown };

/** 飛行ゲームの直近の結果。公開してよい項目だけを取り出す。 */
export async function recentFlightResults(db: DataSource) {
	const rows = await db.getRepository(MiBubbleGameSession).createQueryBuilder('session')
		.select('session.id', 'id')
		.addSelect('session.userId', 'userId')
		.addSelect("session.data -> 'stake'", 'stake')
		.addSelect("session.data -> 'settlement' -> 'amount'", 'earned')
		.addSelect("session.data -> 'flight' -> 'score'", 'score')
		.addSelect("session.data -> 'flight' -> 'level'", 'level')
		.innerJoin('user', 'player', 'player.id = session.userId')
		.where('session.active = false')
		.andWhere("session.data ->> 'phase' = 'settled'")
		.andWhere("session.data -> 'flight' IS NOT NULL")
		.andWhere('player.isSuspended = false')
		.andWhere('player.isDeleted = false')
		.orderBy('session.updatedAt', 'DESC')
		.addOrderBy('session.id', 'DESC')
		.limit(10)
		.getRawMany<FlightHistoryRow>();
	const valid = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
	return rows.flatMap(row => {
		if (!valid(row.stake) || row.stake === 0 || !valid(row.earned) || !valid(row.score)) return [];
		return [{ id: row.id, userId: row.userId, stake: row.stake, earned: row.earned, net: row.earned - row.stake, score: row.score, level: valid(row.level) ? row.level : null }];
	});
}
