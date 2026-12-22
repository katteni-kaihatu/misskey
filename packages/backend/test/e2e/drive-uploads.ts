/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { Blob, FormData } from 'node-fetch';
import { beforeAll, describe, test } from 'vitest';
import { api, post, relativeFetch, signup } from '../utils.js';
import type { entities } from 'misskey-js';

describe('Resumable Drive uploads', () => {
	let admin: entities.SignupResponse;
	let alice: entities.SignupResponse;
	let bob: entities.SignupResponse;
	const partSize = 8 * 1024 * 1024;

	beforeAll(async () => {
		admin = await signup({ username: 'root' });
		alice = await signup({ username: 'uploadalice' });
		bob = await signup({ username: 'uploadbob' });
	}, 120000);

	async function part(uploadId: string, offset: number, bytes: Uint8Array, user = alice) {
		const form = new FormData();
		form.append('i', user.token);
		form.append('uploadId', uploadId);
		form.append('offset', String(offset));
		form.append('file', new Blob([new Uint8Array(bytes)]), 'part');
		return relativeFetch('api/drive/uploads/part', { method: 'POST', body: form });
	}

	test('resumes without duplicating bytes or files, preserves metadata and attaches to a note', async () => {
		const uploadId = randomUUID();
		const data = new Uint8Array(partSize + 3).fill(65);
		data[partSize] = 66;
		const init = { uploadId, size: data.length };
		assert.equal((await api('drive/uploads/init', init)).status, 401);
		const first = data.subarray(0, partSize);
		const last = data.subarray(partSize);
		assert.deepEqual((await api('drive/uploads/init', init, alice)).body, { offset: 0, receivedOffsets: [] });
		assert.equal((await part(uploadId, partSize + 1, last)).status, 400);
		assert.equal((await part(uploadId, 0, last)).status, 400);
		assert.equal((await part(uploadId, 0, data)).status, 413);
		assert.equal((await part(uploadId, 0, first)).status, 200);
		assert.deepEqual((await api('drive/uploads/init', init, alice)).body, { offset: partSize, receivedOffsets: [] });
		assert.equal((await api('drive/uploads/init', { uploadId, size: 1 }, alice)).status, 400);
		assert.equal((await api('drive/uploads/complete', { uploadId }, alice)).status, 400);
		assert.equal((await part(uploadId, 0, first)).status, 200);
		assert.equal((await part(uploadId, partSize, last, bob)).status, 400);
		assert.equal((await api('drive/uploads/abort', { uploadId }, bob)).status, 204);
		assert.equal((await part(uploadId, partSize, last)).status, 200);
		assert.equal((await api('drive/uploads/complete', { uploadId }, bob)).status, 400);
		const folder = await api('drive/folders/create', { name: 'uploads' }, alice);
		const complete = { uploadId, name: 'memo.txt', folderId: folder.body.id, comment: 'test', isSensitive: true, force: true };
		const result = await api('drive/uploads/complete', complete, alice);
		assert.equal(result.status, 200, JSON.stringify(result.body));
		const file = result.body;
		assert.equal(file.size, data.length);
		assert.equal(file.md5, createHash('md5').update(data).digest('hex'));
		assert.equal(file.folderId, folder.body.id);
		assert.equal(file.comment, 'test');
		assert.equal(file.isSensitive, true);
		assert.equal((await api('drive/uploads/complete', complete, alice)).body.id, file.id);
		assert.equal((await post(alice, { fileIds: [file.id] })).fileIds?.[0], file.id);
	}, 60000);

	test('accepts parts in parallel, reports gaps and resumes only the missing part', async () => {
		const uploadId = randomUUID();
		const data = new Uint8Array(3 * partSize + 7).fill(65);
		data.fill(66, partSize, 2 * partSize);
		data.fill(67, 2 * partSize, 3 * partSize);
		data.fill(68, 3 * partSize);
		const init = { uploadId, size: data.length };
		assert.equal((await api('drive/uploads/init', init, alice)).status, 200);
		const responses = await Promise.all([3, 2, 0].map(i => part(uploadId, i * partSize, data.subarray(i * partSize, (i + 1) * partSize))));
		for (const response of responses) assert.equal(response.status, 200, await response.text());
		assert.equal((await api('drive/uploads/complete', { uploadId }, alice)).status, 400);
		assert.deepEqual((await api('drive/uploads/init', init, alice)).body, {
			offset: partSize, receivedOffsets: [2 * partSize, 3 * partSize],
		});
		assert.equal((await part(uploadId, 3 * partSize, new Uint8Array(7))).status, 200);
		assert.deepEqual(await (await part(uploadId, partSize, data.subarray(partSize, 2 * partSize))).json(), { offset: data.length });
		const file = await api('drive/uploads/complete', { uploadId, name: 'parallel.txt', force: true }, alice);
		assert.equal(file.status, 200, JSON.stringify(file.body));
		assert.equal(file.body.md5, createHash('md5').update(data).digest('hex'));
	}, 60000);

	test('returns the same Drive file after losing the response for a one-part upload', async () => {
		const uploadId = randomUUID();
		const init = { uploadId, size: 3 };
		const complete = { uploadId, name: 'small.txt', force: true };
		assert.equal((await api('drive/uploads/init', init, alice)).status, 200);
		assert.equal((await part(uploadId, 0, new Uint8Array([65, 66, 67]))).status, 200);
		const file = await api('drive/uploads/complete', complete, alice);
		assert.equal(file.status, 200);
		assert.deepEqual((await api('drive/uploads/init', init, alice)).body, { offset: 3, receivedOffsets: [] });
		assert.equal((await api('drive/uploads/complete', complete, alice)).body.id, file.body.id);
	});

	test('rejects oversized files and discards a cancelled upload', async () => {
		const uploadId = randomUUID();
		assert.equal((await api('drive/uploads/init', { uploadId, size: 1073741825 }, alice)).status, 413);
		assert.equal((await api('drive/uploads/init', { uploadId, size: 2 }, alice)).status, 200);
		assert.equal((await part(uploadId, 0, new Uint8Array(2))).status, 200);
		assert.equal((await api('drive/uploads/abort', { uploadId }, alice)).status, 204);
		assert.equal((await api('drive/uploads/complete', { uploadId }, alice)).status, 400);
	});
	// Opt in with maxDriveUploadSize: 5368709120 in .config/test.yml and at least 11 GiB free disk.
	test.runIf(process.env.MISSKEY_TEST_LARGE_UPLOAD === '1')('uploads exactly 5 GiB under the 5120 MiB base policy', async () => {
		const size = 5 * 1024 * 1024 * 1024;
		const meta = await api('meta', { detail: true });
		assert.equal(meta.body.maxDriveUploadSize, size);
		assert.equal((await api('admin/roles/update-default-policies', {
			// The admin endpoint currently generates an empty object type for policies.
			policies: { ...meta.body.policies, maxFileSizeMb: 5120, driveCapacityMb: 10240 } as never,
		}, admin)).status, 204);
		const user = await signup({ username: 'largeupload' });
		const uploadId = randomUUID();
		const init = { uploadId, size };
		assert.equal((await api('drive/uploads/init', { uploadId, size: size + 1 }, user)).status, 413);
		const result = await api('drive/uploads/init', init, user);
		assert.equal(result.status, 200, JSON.stringify(result.body));
		const hash = createHash('md5');
		for (let offset = 0; offset < size;) {
			const batch = [];
			do {
				const bytes = new Uint8Array(partSize).fill(65 + (offset / partSize) % 26);
				hash.update(bytes);
				batch.push(part(uploadId, offset, bytes, user));
				offset += partSize;
			} while (batch.length < 6 && offset < size && offset !== size / 2);
			for (const response of await Promise.all(batch)) assert.equal(response.status, 200, await response.text());
			if (offset === size / 2) assert.deepEqual((await api('drive/uploads/init', init, user)).body, { offset, receivedOffsets: [] });
		}
		const file = await api('drive/uploads/complete', { uploadId, name: 'large.txt', force: true }, user);
		assert.equal(file.status, 200, JSON.stringify(file.body));
		assert.equal(file.body.size, size);
		assert.equal(file.body.md5, hash.digest('hex'));
		assert.equal((await api('drive/files/show', { fileId: file.body.id }, user)).body.size, size);
		assert.equal((await api('drive', {}, user)).body.usage, size);
		assert.equal((await post(user, { fileIds: [file.body.id] })).fileIds?.[0], file.body.id);
		await api('drive/files/delete', { fileId: file.body.id }, user);
	}, 900000);
});
