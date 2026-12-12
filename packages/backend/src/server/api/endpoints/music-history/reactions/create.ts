/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MusicHistoryService } from '@/core/MusicHistoryService.js';
import { errors, guard } from '../_schema.js';

export const meta = {
	tags: ['users'], description: 'Music listening history: reactions/create.', requireCredential: true,
	kind: 'write:reactions', errors,
	limit: { duration: 60_000, max: 30 },
	prohibitMoved: true,
} as const;

export const paramDef = {
	type: 'object',
	properties: { entryId: { type: 'string', format: 'misskey:id' }, reaction: { type: 'string', minLength: 1, maxLength: 128 } },
	required: ['entryId', 'reaction'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private history: MusicHistoryService) {
		super(meta, paramDef, (ps, me) => guard(() => history.react(ps.entryId, me, ps.reaction)));
	}
}
