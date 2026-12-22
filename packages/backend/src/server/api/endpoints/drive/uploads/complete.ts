/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DriveUploadService } from '@/core/DriveUploadService.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { uploadError, uploadId, uploadMeta } from '@/server/api/drive-upload.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import type Create from '../files/create.js';
import { meta as createMeta, paramDef as createParams } from '../files/create.js';

export const meta = {
	...uploadMeta,
	description: 'Register the completed upload in Drive. Repeating this returns the same file.',
	limit: { key: 'drive/files/create', duration: 3600000, max: 120 },
	errors: { ...createMeta.errors, ...uploadMeta.errors },
	res: createMeta.res,
} as const;

export const paramDef = {
	type: 'object',
	properties: { ...createParams.properties, uploadId },
	required: ['uploadId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private uploads: DriveUploadService,
		@Inject('ep:drive/files/create') private create: Create,
		private files: DriveFileEntityService,
	) {
		super(meta, paramDef, async (ps, me, token, _file, _cleanup, ip, headers) => {
			const id = await this.uploads.complete(me, token?.id, ps.uploadId, async path => {
				const file = await this.create.createFile(ps, me, { path, name: null }, ip, headers);
				return file.id;
			}).catch(uploadError);
			return this.files.pack(id, { self: true });
		});
	}
}
