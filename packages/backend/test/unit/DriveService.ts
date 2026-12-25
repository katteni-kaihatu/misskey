/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { afterAll, beforeAll, beforeEach, describe, test, expect, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import {
	DeleteObjectCommand,
	DeleteObjectCommandOutput,
	InvalidObjectState,
	NoSuchKey,
	S3Client,
} from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import { GlobalModule } from '@/GlobalModule.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import { DriveService } from '@/core/DriveService.js';
import { CoreModule } from '@/core/CoreModule.js';
import type { TestingModule } from '@nestjs/testing';

describe('DriveService', () => {
	let app: TestingModule;
	let driveService: DriveService;
	const s3Mock = mockClient(S3Client);

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
			providers: [DriveService],
		}).compile();
		app.enableShutdownHooks();
		driveService = app.get<DriveService>(DriveService);
	});

	beforeEach(async () => {
		s3Mock.reset();
	});

	afterAll(async () => {
		await app.close();
	});

	test.each([true, false])('remove an unregistered upload and thumbnail (internal: %s)', async storedInternal => {
		const local = vi.spyOn(driveService['internalStorageService'], 'del').mockImplementation(() => {});
		const remote = vi.spyOn(driveService, 'deleteObjectStorageFile').mockResolvedValue(undefined);
		vi.spyOn(driveService['driveFilesRepository'], 'insertOne').mockRejectedValueOnce(new Error('registration failed'));
		try {
			const file = Object.assign(new MiDriveFile(), { storedInternal, accessKey: 'original', thumbnailUrl: 'thumb', thumbnailAccessKey: 'small', webpublicAccessKey: 'unused' });
			await expect(driveService['registerStoredFile'](file)).rejects.toThrow('registration failed');
			expect((storedInternal ? local : remote).mock.calls).toEqual([['original'], ['small']]);
			expect(storedInternal ? remote : local).not.toHaveBeenCalled();
		} finally {
			vi.restoreAllMocks();
		}
	});

	describe('Object storage', () => {
		test('delete a file', async () => {
			s3Mock.on(DeleteObjectCommand)
				.resolves({} as DeleteObjectCommandOutput);

			await driveService.deleteObjectStorageFile('peace of the world');
		});

		test('delete a file then unexpected error', async () => {
			s3Mock.on(DeleteObjectCommand)
				.rejects(new InvalidObjectState({ $metadata: {}, message: '' }));

			await expect(driveService.deleteObjectStorageFile('unexpected')).rejects.toThrow(Error);
		});

		test('delete a file with no valid key', async () => {
			// Some S3 implementations returns 404 Not Found on deleting with a non-existent key
			s3Mock.on(DeleteObjectCommand)
				.rejects(new NoSuchKey({ $metadata: {}, message: 'allowed error.' }));

			await driveService.deleteObjectStorageFile('lol no way');
		});
	});
});
