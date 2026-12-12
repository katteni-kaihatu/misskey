/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { SchemaType } from '@/misc/json-schema.js';
import { MetaService } from '@/core/MetaService.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { bubbleWorkerCommand } from '@/core/bubble-challenge/proxy.js';
import { defaultChallengeSettings } from '@/core/bubble-challenge/contracts.js';
import { FLIGHT_MAX_SCORE, flightResponseSchema } from '@/core/bubble-challenge/flight.js';
import { FLIGHT_MAX_FRAMES, FLIGHT_MAX_FLAPS } from 'misskey-bubble-game/flight.js';

export const meta = {
	tags: ['games'],
	requireCredential: true,
	secure: true,
	limit: { duration: 1000, max: 20 },
	errors: {
		disabled: {
			message: 'The flight challenge is not accepting entries.',
			code: 'FLIGHT_DISABLED',
			id: '88dde370-606a-4163-a7a3-0454183dd381',
		},
		linkRequired: {
			message: 'Link your account with KokoAuth first.',
			code: 'FLIGHT_LINK_REQUIRED',
			id: '0764a54e-8dca-453a-b1f0-a7320aa0375a',
		},
	},
	res: flightResponseSchema,
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		action: { type: 'string', enum: ['config', 'create', 'poll', 'cancel', 'progress', 'finish', 'pay', 'authorize'] },
		additionalAmount: { type: 'integer', minimum: 1, maximum: 1000000 },
		authorizationId: { type: 'string', pattern: '^[0-9a-f-]{36}$' },
		id: { type: 'string', pattern: '^[0-9a-f-]{36}$' },
		stake: { type: 'integer', minimum: 1, maximum: 10000 },
		score: { type: 'integer', minimum: 0, maximum: FLIGHT_MAX_SCORE },
		frame: { type: 'integer', minimum: 0, maximum: FLIGHT_MAX_FRAMES },
		flaps: { type: 'array', maxItems: FLIGHT_MAX_FLAPS, items: { type: 'integer', minimum: 0, maximum: FLIGHT_MAX_FRAMES } },
	},
	required: ['action'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.config)
		private config: Config,

		private metaService: MetaService,
	) {
		super(meta, paramDef, async (ps, me) => {
			let authId: string | undefined;
			if (ps.action === 'create') {
				const stored = await this.metaService.fetch();
				const settings = { ...defaultChallengeSettings, ...stored.bubbleGameSettings };
				if (!settings.flightEnabled || !stored.bubbleGameApiKey) throw new ApiError(meta.errors.disabled);
				const query = new URLSearchParams({ misskeyId: me.id, misskeyHost: this.config.url });
				const response = await fetch(`${settings.authUrl}/api/user/search?${query}`, { signal: AbortSignal.timeout(10000) });
				const identity = await response.json() as { success: boolean; data?: { id?: string } };
				if (!response.ok || !identity.success || !identity.data?.id) throw new ApiError(meta.errors.linkRequired);
				authId = identity.data.id;
			}
			return await bubbleWorkerCommand<SchemaType<typeof flightResponseSchema>>({ ...ps, game: 'flight', userId: me.id, authId });
		});
	}
}
