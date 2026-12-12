/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MusicHistoryService } from '@/core/MusicHistoryService.js';
import { errors, guard, entrySchema } from './_schema.js';

export const meta = {
	tags: ['users'], description: 'Music listening history: list.', requireCredential: true,
	kind: 'read:account', errors,
	limit: { duration: 60_000, max: 120 },
	res: { type: 'array', optional: false, nullable: false, items: entrySchema },
} as const;

export const paramDef = {
	type: 'object',
	properties: { mode: { type: 'string', enum: ['global', 'following'], default: 'global' }, limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 }, untilId: { type: 'string', format: 'misskey:id' }, sinceId: { type: 'string', format: 'misskey:id' } },
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private history: MusicHistoryService) {
		super(meta, paramDef, (ps, me) => guard(() => history.list(me, ps)));
	}
}
