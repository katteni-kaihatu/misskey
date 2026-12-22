/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { DriveUploadService, UPLOAD_PART_SIZE } from '@/core/DriveUploadService.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { offsetResponse, uploadError, uploadId, uploadMeta } from '@/server/api/drive-upload.js';

export const meta = {
	...uploadMeta,
	description: 'Store an 8 MiB part at an aligned byte offset in any order. Only the final part may be smaller. Returns the first missing byte or the file size.',
	limit: { duration: 60000, max: 600 },
	requireFile: true,
	maxUploadBytes: UPLOAD_PART_SIZE,
	res: offsetResponse,
} as const;

export const paramDef = {
	type: 'object',
	properties: { uploadId, offset: { type: 'integer', minimum: 0, maximum: 2147483647 } },
	required: ['uploadId', 'offset'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private uploads: DriveUploadService) {
		super(meta, paramDef, async (ps, me, token, file, cleanup) => {
			try {
				return await this.uploads.part(me, token?.id, ps.uploadId, ps.offset, file!.path).catch(uploadError);
			} finally {
				cleanup!();
			}
		});
	}
}
