/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { UploadError } from '@/core/DriveUploadService.js';
import { ApiError } from './error.js';

export const uploadId = { type: 'string', pattern: '^[a-f0-9-]{36}$', maxLength: 36 } as const;

export const uploadMeta = {
	tags: ['drive'],
	requireCredential: true,
	prohibitMoved: true,
	kind: 'write:drive',
	errors: {
		invalidUpload: { message: 'Upload expired or invalid part.', code: 'INVALID_UPLOAD', id: '3a9dbc8c-5282-4632-b8b2-0ae00b2bb725' },
		tooLarge: { message: 'File exceeds the size limit.', code: 'MAX_FILE_SIZE_EXCEEDED', id: '95c0643f-d932-4a86-85a1-92f5d70e9555', httpStatusCode: 413 },
		noSpace: { message: 'Insufficient space for another upload.', code: 'NO_FREE_SPACE', id: '7514f9b3-3add-400c-b1a3-32a6460e8c23' },
		busy: { message: 'Upload in progress. Retry later.', code: 'UPLOAD_BUSY', id: '82001fbd-1f7c-4042-a21b-4650a904bf2e', httpStatusCode: 409 },
	},
} as const;

export const offsetResponse = {
	type: 'object',
	optional: false, nullable: false,
	properties: {
		offset: { type: 'integer', optional: false, nullable: false },
	},
} as const;

export function uploadError(err: unknown): never {
	if (!(err instanceof UploadError)) throw err;
	const errors = uploadMeta.errors;
	throw new ApiError({
		INVALID_UPLOAD: errors.invalidUpload,
		TOO_LARGE: errors.tooLarge,
		NO_SPACE: errors.noSpace,
		BUSY: errors.busy,
	}[err.reason]);
}
