/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { GridspaceLinkError, GridspaceLinkService } from '@/core/gridspace/GridspaceLinkService.js';
import { GridspacePrivateService } from '@/core/gridspace/GridspacePrivateService.js';
import { videoProperties, VIDEO_REQUESTS_PER_MINUTE } from '@/core/gridspace/private-video.js';

export const meta = {
	tags: ['notes'], requireCredential: true, kind: 'read:gridspace-private',
	limit: { duration: 60000, max: VIDEO_REQUESTS_PER_MINUTE },
	errors: { unavailable: { message: 'This private video is unavailable.', code: 'GRIDSPACE_PRIVATE_UNAVAILABLE', id: '3dbfcadd-a245-4459-bbff-51a64685c588' } },
	res: { type: 'object', optional: false, nullable: false, properties: {
		data: { type: 'string', optional: false, nullable: false },
		type: { type: 'string', optional: false, nullable: false },
		offset: { type: 'number', optional: false, nullable: false },
		total: { type: 'number', optional: false, nullable: false },
	} },
} as const;

export const paramDef = {
	type: 'object', properties: videoProperties, required: ['noteId', 'fileId', 'offset', 'length'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private reader: GridspacePrivateService, private links: GridspaceLinkService) {
		super(meta, paramDef, async (ps, me, token) => {
			try {
				this.links.assertPrivateCaller(token);
				const { noteId, fileId, channelId, offset, length } = ps;
				return await this.reader.video(me, { noteId, fileId, channelId, offset, length });
			} catch (error) {
				// Storage errors may contain a path or a signed URL.
				throw new ApiError(meta.errors.unavailable, { reason: error instanceof GridspaceLinkError ? error.code : 'UNAVAILABLE' });
			}
		});
	}
}
