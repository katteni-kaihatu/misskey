/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { GridspacePlacementService } from '@/core/gridspace/GridspacePlacementService.js';
import { PlacementError } from '@/core/NotePlacementService.js';
import { GridspaceLinkError, GridspaceLinkService } from '@/core/gridspace/GridspaceLinkService.js';

export const meta = {
	tags: ['channels'], requireCredential: true, kind: 'write:notes', prohibitMoved: true,
	description: 'Removes one channel placement. Apps require read:gridspace-private and must own the local original. Peer channels also require write:gridspace-channel.',
	limit: { duration: 60_000, max: 30 },
	errors: { unavailable: { message: 'The channel placement is unavailable.', code: 'PLACEMENT_UNAVAILABLE', id: 'ec57b320-b408-45b0-8277-f2079835280d' } },
} as const;

export const paramDef = {
	type: 'object', properties: { canonicalUri: { type: 'string', maxLength: 512 }, channelOrigin: { type: 'string', maxLength: 512 }, channelId: { type: 'string', pattern: '^[a-zA-Z0-9]{1,32}$' } }, required: ['canonicalUri', 'channelOrigin', 'channelId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(placements: GridspacePlacementService, links: GridspaceLinkService, @Inject(DI.config) config: Config) {
		super(meta, paramDef, async (ps, me, token) => {
			try {
				links.assertPrivateCaller(token);
				if (token && (!token.permission.includes('read:gridspace-private') ||
					(ps.channelOrigin !== config.url && !token.permission.includes('write:gridspace-channel')))) throw new GridspaceLinkError('AUTHORIZATION_REVOKED');
				return await placements.remove(me, ps, token != null);
			} catch (error) {
				if (error instanceof PlacementError) throw new ApiError(meta.errors.unavailable, { reason: error.message });
				if (error instanceof GridspaceLinkError) throw new ApiError(meta.errors.unavailable, { reason: error.code });
				throw error;
			}
		});
	}
}
