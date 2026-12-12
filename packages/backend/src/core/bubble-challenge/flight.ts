/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { paymentAuthorizationProperties } from './contracts.js';
import type { ChallengeSettings, FlightTier } from './contracts.js';

export const FLIGHT_MAX_SCORE = 100000;

/** 開始時に確定し、試合の途中で設定が変わっても動かさない条件。 */
export type FlightTerms = { level: number; unit: number; rewardLimit: number };

/** 参加額の安い順に並べた段階。同じ参加額が重複していたら先のものを使う。 */
export function flightTiers(policy: Pick<ChallengeSettings, 'flightTiers'>): FlightTier[] {
	const seen = new Set<number>();
	return [...policy.flightTiers].sort((a, b) => a.stake - b.stake).filter(tier => !seen.has(tier.stake) && !!seen.add(tier.stake));
}

export function flightTerms(policy: Pick<ChallengeSettings, 'flightTiers' | 'flightRewardMultiplier'>, stake: number): FlightTerms | null {
	const level = flightTiers(policy).findIndex(tier => tier.stake === stake);
	if (level < 0) return null;
	return { level, unit: Math.floor(stake * flightTiers(policy)[level].percent / 100), rewardLimit: stake * policy.flightRewardMultiplier };
}

export function flightReward(terms: Pick<FlightTerms, 'unit' | 'rewardLimit'>, score: number): number {
	return Math.min(Math.max(0, Math.floor(score)) * terms.unit, terms.rewardLimit);
}

const flightPhases = ['pending', 'playing', 'settling', 'settled', 'refunding', 'refunded', 'expired'] as const;

export const flightSessionSchema = {
	type: 'object', optional: false, nullable: true,
	properties: {
		id: { type: 'string', optional: false, nullable: false },
		seed: { type: 'string', optional: false, nullable: false },
		phase: { type: 'string', optional: false, nullable: false, enum: flightPhases },
		stake: { type: 'integer', optional: false, nullable: false },
		level: { type: 'integer', optional: false, nullable: false },
		unit: { type: 'integer', optional: false, nullable: false },
		rewardLimit: { type: 'integer', optional: false, nullable: false },
		score: { type: 'integer', optional: false, nullable: false },
		earned: { type: 'integer', optional: false, nullable: false },
		paymentUrl: { type: 'string', optional: false, nullable: true },
		...paymentAuthorizationProperties,
		lastError: { type: 'string', optional: false, nullable: true },
	},
} as const;

export const flightResponseSchema = {
	type: 'object', optional: false, nullable: false,
	properties: {
		enabled: { type: 'boolean', optional: false, nullable: false },
		rewardMultiplier: { type: 'integer', optional: false, nullable: false },
		tiers: { type: 'array', optional: false, nullable: false, items: {
			type: 'object', optional: false, nullable: false,
			properties: {
				stake: { type: 'integer', optional: false, nullable: false },
				percent: { type: 'integer', optional: false, nullable: false },
			},
		} },
		session: flightSessionSchema,
	},
} as const;
