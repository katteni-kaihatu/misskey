/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MusicHistoryService } from '@/core/MusicHistoryService.js';
import { errors, guard, entrySchema } from './_schema.js';

export const meta = {
	tags: ['users'], description: 'Music listening history: show.', requireCredential: true,
	kind: 'read:account', errors,
	limit: { duration: 60_000, max: 120 },
	res: entrySchema,
} as const;

export const paramDef = {
	type: 'object',
	properties: { entryId: { type: 'string', format: 'misskey:id' } },
	required: ['entryId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private history: MusicHistoryService) {
		super(meta, paramDef, (ps, me) => guard(() => history.show(ps.entryId, me)));
	}
}
