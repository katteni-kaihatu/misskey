/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { recentFlightResults } from '@/core/bubble-challenge/history.js';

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
				earned: { type: 'integer', optional: false, nullable: false },
				net: { type: 'integer', optional: false, nullable: false },
				score: { type: 'integer', optional: false, nullable: false },
				level: { type: 'integer', optional: false, nullable: true },
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.db)
		private db: DataSource,

		private userEntityService: UserEntityService,
	) {
		super(meta, paramDef, async () => {
			const records = await recentFlightResults(this.db);
			const users = await this.userEntityService.packMany([...new Set(records.map(row => row.userId))], null, { schema: 'UserLite' });
			return records.flatMap(({ userId, ...record }) => {
				const user = users.find(value => value.id === userId);
				return user ? [{ ...record, user }] : [];
			});
		});
	}
}
