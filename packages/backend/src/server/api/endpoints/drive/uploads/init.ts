/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { DriveUploadService } from '@/core/DriveUploadService.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { offsetResponse, uploadError, uploadId, uploadMeta } from '@/server/api/drive-upload.js';

export const meta = {
	...uploadMeta,
	description: 'Start or resume an upload by client UUID. Returns the first missing byte and the offsets of parts received beyond it.',
	limit: { duration: 3600000, max: 240 },
	res: {
		...offsetResponse,
		properties: {
			...offsetResponse.properties,
			receivedOffsets: {
				type: 'array', optional: false, nullable: false,
				items: { type: 'integer', optional: false, nullable: false },
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	// Let the service report oversized files as 413, including one byte above the configured maximum.
	properties: { uploadId, size: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } },
	required: ['uploadId', 'size'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private uploads: DriveUploadService) {
		super(meta, paramDef, async (ps, me, token) => {
			return this.uploads.init(me, token?.id, ps.uploadId, ps.size).catch(uploadError);
		});
	}
}
