/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { challengeGameModes } from '@/core/bubble-challenge/contracts.js';
import { recentChallengeResults } from '@/core/bubble-challenge/history.js';

export const meta = {
	tags: ['games'],
	requireCredential: false,
	allowGet: true,
	cacheSec: 10,
	res: {
		type: 'array', optional: false, nullable: false,
		items: {
			type: 'object', optional: false, nullable: false,
			properties: {
				id: { type: 'string', format: 'uuid', optional: false, nullable: false },
				user: { type: 'object', ref: 'UserLite', optional: false, nullable: false },
				stake: { type: 'integer', optional: false, nullable: false },
				earned: { type: 'number', optional: false, nullable: false },
				net: { type: 'number', optional: false, nullable: false },
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: { gameMode: { type: 'string', enum: challengeGameModes } },
	required: ['gameMode'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(@Inject(DI.db) db: DataSource, userEntityService: UserEntityService) {
		super(meta, paramDef, async ps => {
			const records = await recentChallengeResults(db, ps.gameMode);
			const users = await userEntityService.packMany([...new Set(records.map(row => row.userId))], null, { schema: 'UserLite' });
			return records.flatMap(({ userId, ...record }) => {
				const user = users.find(value => value.id === userId);
				return user ? [{ ...record, user }] : [];
			});
		});
	}
}
