/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DriveUploadService } from '@/core/DriveUploadService.js';
import type { MiLocalUser } from '@/models/User.js';

describe('DriveUploadService', () => {
	let root: string;
	let service: DriveUploadService;
	let source: string;
	const user = { id: 'author' } as MiLocalUser;
	const policies = { maxFileSizeMb: 1024, driveCapacityMb: 1024 };
	const mb = 1024 * 1024;

	beforeEach(async () => {
		root = await fs.mkdtemp(join(tmpdir(), 'drive-upload-test-'));
		source = join(root, 'source');
		await fs.writeFile(source, 'abc');
		service = new DriveUploadService(
			{ maxFileSize: 250 * mb, maxDriveUploadSize: 1024 * mb, driveUploadDir: join(root, 'uploads') } as never,
			{ set: async () => 'OK', get: async () => null } as never,
			{ getUserPolicies: async () => policies } as never,
			{ calcDriveUsageOf: async () => 0 } as never,
		);
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await fs.rm(root, { recursive: true, force: true });
	});

	test('reserves the entire size, isolates app tokens, and releases reservations after expiry', async () => {
		await service.init(user, 'app', 'large', 1024 * mb);
		await expect(service.init(user, 'other', 'large', 1)).rejects.toMatchObject({ reason: 'NO_SPACE' });
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 24 * 60 * 60 * 1000 + 1);
		await service.sweep();
		expect(await fs.readdir(join(root, 'uploads'))).toEqual([]);
		await service.init(user, 'other', 'large', 3);
		await expect(service.part(user, 'app', 'large', 0, source)).rejects.toMatchObject({ reason: 'INVALID_UPLOAD' });
	});

	test('keeps data after a storage failure and rechecks role limits at completion', async () => {
		await service.init(user, undefined, 'retry', 3);
		await service.part(user, undefined, 'retry', 0, source);
		const create = vi.fn(async (path: string) => {
			expect(await fs.readFile(path, 'utf8')).toBe('abc');
			return 'saved';
		}).mockRejectedValueOnce(new Error('storage failed'));
		await expect(service.complete(user, undefined, 'retry', create)).rejects.toThrow('storage failed');
		policies.maxFileSizeMb = 0;
		try {
			await expect(service.complete(user, undefined, 'retry', create)).rejects.toMatchObject({ reason: 'TOO_LARGE' });
		} finally {
			policies.maxFileSizeMb = 1024;
		}
		expect(await service.complete(user, undefined, 'retry', create)).toBe('saved');
		expect(await service.complete(user, undefined, 'retry', create)).toBe('saved');
		expect(create).toHaveBeenCalledTimes(2);
	});

	test('never treats missing bytes as a resumable prefix', async () => {
		await service.init(user, undefined, 'broken', 3);
		await service.part(user, undefined, 'broken', 0, source);
		const owners = await fs.readdir(join(root, 'uploads'));
		const dir = join(root, 'uploads', owners[0]);
		const data = (await fs.readdir(dir)).find(name => name.endsWith('.data'))!;
		await fs.truncate(join(dir, data), 1);
		expect(await service.init(user, undefined, 'broken', 3)).toEqual({ offset: 0, receivedOffsets: [] });
	});

	test('invalidates a truncated out-of-order part even when the prefix is empty', async () => {
		const size = 8 * mb + 3;
		await service.init(user, undefined, 'gap', size);
		expect(await service.part(user, undefined, 'gap', 8 * mb, source)).toEqual({ offset: 0 });
		expect(await service.init(user, undefined, 'gap', size)).toEqual({ offset: 0, receivedOffsets: [8 * mb] });
		const dir = join(root, 'uploads', (await fs.readdir(join(root, 'uploads')))[0]);
		const data = (await fs.readdir(dir)).find(name => name.endsWith('.data'))!;
		await fs.truncate(join(dir, data), size - 1);
		expect(await service.init(user, undefined, 'gap', size)).toEqual({ offset: 0, receivedOffsets: [] });
	});
});
