/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { DriveUploadService } from '@/core/DriveUploadService.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { uploadError, uploadId, uploadMeta } from '@/server/api/drive-upload.js';

export const meta = {
	...uploadMeta,
	description: 'Discard an unfinished upload.',
	limit: { duration: 3600000, max: 240 },
} as const;

export const paramDef = {
	type: 'object',
	properties: { uploadId },
	required: ['uploadId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private uploads: DriveUploadService) {
		super(meta, paramDef, async (ps, me, token) => {
			return this.uploads.abort(me, token?.id, ps.uploadId).catch(uploadError);
		});
	}
}
