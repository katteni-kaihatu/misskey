/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const challengeGameModes = ['normal', 'square', 'yen', 'sweets'] as const;
export type ChallengeGameMode = typeof challengeGameModes[number];

/** percent: やぐら1個の通過で得る報酬（参加額に対する％）。難易度は参加額の安い順に上がる。 */
export type FlightTier = { stake: number; percent: number };

export type ChallengeSettings = {
	enabled: boolean;
	bankApiUrl: string;
	bankPageUrl: string;
	authUrl: string;
	stakes: number[];
	rewardMultiplier: number;
	fragmentPercent: number;
	fragmentEvery: number;
	bonusChancePercent: number;
	idleSeconds: number;
	flightEnabled: boolean;
	flightTiers: FlightTier[];
	flightRewardMultiplier: number;
};

export const defaultChallengeSettings: ChallengeSettings = {
	enabled: false,
	bankApiUrl: 'https://zoubank.resonite.love/api',
	bankPageUrl: 'https://zoubank.resonite.love',
	authUrl: 'https://auth.resonite.love',
	stakes: [100, 200, 500],
	rewardMultiplier: 5,
	fragmentPercent: 10,
	fragmentEvery: 8,
	bonusChancePercent: 2,
	idleSeconds: 120,
	flightEnabled: false,
	flightTiers: [{ stake: 100, percent: 3 }, { stake: 200, percent: 5 }, { stake: 500, percent: 8 }],
	flightRewardMultiplier: 5,
};

export const challengeSettingsParamDef = {
	type: 'object',
	properties: {
		enabled: { type: 'boolean' },
		bankApiUrl: { type: 'string', maxLength: 512 },
		bankPageUrl: { type: 'string', maxLength: 512 },
		authUrl: { type: 'string', maxLength: 512 },
		stakes: { type: 'array', minItems: 1, maxItems: 8, uniqueItems: true, items: { type: 'integer', minimum: 1, maximum: 10000 } },
		rewardMultiplier: { type: 'integer', minimum: 1, maximum: 10 },
		fragmentPercent: { type: 'integer', minimum: 0, maximum: 100 },
		fragmentEvery: { type: 'integer', minimum: 1, maximum: 100 },
		bonusChancePercent: { type: 'integer', minimum: 0, maximum: 100, default: 2 },
		idleSeconds: { type: 'integer', minimum: 30, maximum: 600 },
		// 飛行ゲームの3項目は省略可。省略されたときは保存済みの値を残すので、default を付けない。
		flightEnabled: { type: 'boolean' },
		flightTiers: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object', properties: {
			stake: { type: 'integer', minimum: 1, maximum: 10000 },
			percent: { type: 'integer', minimum: 1, maximum: 100 },
		}, required: ['stake', 'percent'] } },
		flightRewardMultiplier: { type: 'integer', minimum: 1, maximum: 10 },
	},
	required: ['enabled', 'bankApiUrl', 'bankPageUrl', 'authUrl', 'stakes', 'rewardMultiplier', 'fragmentPercent', 'fragmentEvery', 'bonusChancePercent', 'idleSeconds'],
} as const;

export const challengeSettingsSchema = { ...challengeSettingsParamDef, optional: false, nullable: false } as const;

export const paymentAuthorizationProperties = {
	authorizationUrl: { type: 'string', optional: false, nullable: true },
	authorization: { type: 'object', optional: false, nullable: true, properties: {
		id: { type: 'string', optional: false, nullable: true },
		ready: { type: 'boolean', optional: false, nullable: false },
		remaining: { type: 'integer', optional: false, nullable: false },
		perPaymentLimit: { type: 'integer', optional: false, nullable: false },
		accountName: { type: 'string', optional: false, nullable: true },
	} },
} as const;

export const challengeSessionSchema = {
	type: 'object', optional: false, nullable: true,
	properties: {
		id: { type: 'string', optional: false },
		gameMode: { type: 'string', optional: false, nullable: false, enum: challengeGameModes },
		gameVersion: { type: 'integer', optional: false, nullable: false },
		bonusChancePercent: { type: 'integer', optional: false, nullable: false },
		bonusPairs: { type: 'integer', optional: false, nullable: false },
		bonusClears: { type: 'integer', optional: false, nullable: false },
		bonusUnits: { type: 'integer', optional: false, nullable: false },
		bonusAmount: { type: 'number', optional: false, nullable: false },
		phase: { type: 'string', optional: false, enum: ['pending', 'playing', 'settling', 'settled', 'refunding', 'refunded', 'expired'] },
		stake: { type: 'integer', optional: false },
		rewardMultiplier: { type: 'integer', optional: false },
		fragmentCap: { type: 'integer', optional: false },
		fragmentEvery: { type: 'integer', optional: false },
		fragmentProgress: { type: 'integer', optional: false },
		annihilations: { type: 'integer', optional: false },
		fragments: { type: 'integer', optional: false },
		earned: { type: 'number', optional: false },
		score: { type: 'integer', optional: false },
		maxCombo: { type: 'integer', optional: false },
		frame: { type: 'integer', optional: false },
		sequence: { type: 'integer', optional: false },
		replay: { type: 'object', optional: true, properties: {
			seed: { type: 'string', optional: false },
			frame: { type: 'integer', optional: false },
			inputs: { type: 'array', optional: false, items: { type: 'object', properties: {
				frame: { type: 'integer', optional: false }, sequence: { type: 'integer', optional: false },
				operation: { type: 'string', optional: false, enum: ['drop', 'hold', 'surrender'] }, x: { type: 'number', optional: false },
			} } },
		} },
		paymentUrl: { type: 'string', optional: false, nullable: true },
		...paymentAuthorizationProperties,
		lastError: { type: 'string', optional: false, nullable: true },
		hold: { type: 'integer', optional: false, nullable: true },
		next: { type: 'array', optional: false, items: { type: 'integer' } },
		bodies: { type: 'array', optional: false, items: { type: 'object', properties: {
			id: { type: 'integer', optional: false }, level: { type: 'integer', optional: false },
			x: { type: 'number', optional: false }, y: { type: 'number', optional: false }, angle: { type: 'number', optional: false },
		} } },
	},
} as const;

export const challengeResponseSchema = {
	type: 'object', optional: false, nullable: false,
	properties: {
		enabled: { type: 'boolean', optional: false },
		settings: challengeSettingsSchema,
		session: challengeSessionSchema,
	},
} as const;
