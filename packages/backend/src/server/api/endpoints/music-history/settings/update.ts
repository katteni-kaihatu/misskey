/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MusicHistoryService } from '@/core/MusicHistoryService.js';
import { errors, guard, settingsSchema } from '../_schema.js';

export const meta = {
	tags: ['users'], description: 'Music listening history: settings/update.', requireCredential: true,
	kind: 'write:account', errors,
	limit: { duration: 60_000, max: 30 },
	prohibitMoved: true,
	res: settingsSchema,
} as const;

export const paramDef = {
	type: 'object',
	properties: { visibility: { type: 'string', enum: ['off', 'public', 'followers'] } },
	required: ['visibility'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private history: MusicHistoryService) {
		super(meta, paramDef, (ps, me) => guard(() => history.setVisibility(me.id, ps.visibility)));
	}
}
