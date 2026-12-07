/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { GridspaceHistoryService } from '@/core/gridspace/GridspaceHistoryService.js';

export const meta = {
	tags: ['users'], requireCredential: false,
	description: 'Resolve native account IDs for an active, mutually verified GridSpace link.',
	limit: { duration: 60000, max: 120 },
	res: {
		type: 'object', optional: false, nullable: false,
		properties: {
			linked: { type: 'boolean', optional: false, nullable: false },
			available: { type: 'boolean', optional: false, nullable: false },
			identities: { type: 'array', optional: false, nullable: false, items: {
				type: 'object', optional: false, nullable: false, properties: {
					origin: { type: 'string', optional: false, nullable: false },
					userId: { type: 'string', optional: false, nullable: false },
					username: { type: 'string', optional: false, nullable: false },
				},
			} },
		},
	},
} as const;

export const paramDef = {
	type: 'object', properties: {
		origin: { type: 'string', maxLength: 512 },
		userId: { type: 'string', format: 'misskey:id', maxLength: 32 },
	}, required: ['origin', 'userId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private history: GridspaceHistoryService) {
		super(meta, paramDef, ps => this.history.identity(ps.origin, ps.userId));
	}
}
