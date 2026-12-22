/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { uploadDriveFile, uploadPartSize } from '@/utility/drive-upload.js';

type Request = { path: string; body: FormData | string };
type Reply = { status: number; response?: unknown };
let requests: Request[];
let respond: (request: Request) => Reply;

class RequestMock {
	public upload = {};
	public path = '';
	public status = 0;
	public response: unknown;
	public onload!: () => void;
	public onloadend!: () => void;
	public onabort!: () => void;

	public open(_method: string, url: string) {
		this.path = url;
	}

	public setRequestHeader() {}
	public abort() {
		this.onabort();
		this.onloadend();
	}

	public send(body: FormData | string) {
		const request = { path: this.path, body };
		requests.push(request);
		const reply = respond(request);
		this.status = reply.status;
		this.response = reply.response;
		this.onload();
		this.onloadend();
	}
}

function options(lastByte = 1) {
	const data = new Uint8Array(uploadPartSize + 1);
	data[uploadPartSize] = lastByte;
	return {
		file: new Blob([data]),
		token: 'test',
		userId: 'user',
		url: '/api',
		signal: new AbortController().signal,
		metadata: { name: 'upload.mp4', comment: 'caption', folderId: 'folder', isSensitive: true, force: true },
		onProgress: vi.fn(),
	};
}

describe('Drive uploads', () => {
	beforeEach(() => {
		requests = [];
		localStorage.clear();
		vi.stubGlobal('XMLHttpRequest', RequestMock);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	test('keeps the original single request for small uploads', async () => {
		respond = () => ({ status: 200, response: { id: 'small' } });
		await uploadDriveFile({ ...options(), file: new Blob(['small']) }, false);
		expect(requests.map(r => r.path)).toEqual(['/api/drive/files/create']);
		expect((requests[0].body as FormData).get('comment')).toBe('caption');
	});

	test('resumes after reselecting the same content and forgets completed uploads', async () => {
		const ids: string[] = [];
		let interrupted = true;
		respond = ({ path, body }) => {
			if (path.endsWith('/init')) {
				ids.push(JSON.parse(body as string).uploadId);
				return { status: 200, response: { offset: interrupted ? 0 : uploadPartSize } };
			}
			if (path.endsWith('/part')) {
				const offset = Number((body as FormData).get('offset'));
				if (interrupted && offset) return { status: 429 };
				return { status: 200, response: { offset: offset + ((body as FormData).get('file') as Blob).size } };
			}
			return { status: 200, response: { id: 'saved' } };
		};
		await expect(uploadDriveFile(options(), true)).rejects.toMatchObject({ status: 429 });
		await expect(uploadDriveFile(options(2), true)).rejects.toMatchObject({ status: 429 });
		interrupted = false;
		requests = [];
		const next = options();
		vi.resetModules();
		const reloaded = await import('@/utility/drive-upload.js');
		expect(await reloaded.uploadDriveFile(next, true)).toEqual({ id: 'saved' });
		expect(next.onProgress).toHaveBeenCalledWith({ total: uploadPartSize + 1, loaded: uploadPartSize });
		expect(ids[0]).not.toBe(ids[1]);
		expect(ids[0]).toBe(ids[2]);
		expect(requests.filter(r => r.path.endsWith('/part'))).toHaveLength(1);
		expect(JSON.parse(requests.at(-1)!.body as string)).toMatchObject(next.metadata);
		await reloaded.uploadDriveFile(options(), true);
		expect(ids[3]).not.toBe(ids[0]);
	});

	test('retries a dropped part without resending earlier parts', async () => {
		let attempts = 0;
		respond = ({ path }) => {
			if (path.endsWith('/init')) return { status: 200, response: { offset: uploadPartSize } };
			if (path.endsWith('/part')) {
				if (++attempts === 1) return { status: 0 };
				return { status: 200, response: { offset: uploadPartSize + 1 } };
			}
			return { status: 200, response: { id: 'uploaded' } };
		};
		await uploadDriveFile(options(), true);
		expect(attempts).toBe(2);
		expect(requests[1].body).toBe(requests[2].body);
	});

	test('retains the same upload in memory without local storage or a stable generated filename', async () => {
		vi.stubGlobal('localStorage', undefined);
		const ids: string[] = [];
		respond = ({ body }) => {
			ids.push(JSON.parse(body as string).uploadId);
			return { status: 429 };
		};
		for (const name of ['a.mp4', 'b.mp4']) {
			const input = options(3);
			input.metadata.name = name;
			await expect(uploadDriveFile({ ...input, autoName: true }, true)).rejects.toMatchObject({ status: 429 });
		}
		expect(ids[0]).toBe(ids[1]);
	});

	test('cancelling a partial upload discards its session', async () => {
		const controller = new AbortController();
		respond = () => ({ status: 200, response: { offset: uploadPartSize } });
		await expect(uploadDriveFile({ ...options(), signal: controller.signal, onProgress: () => controller.abort() }, true)).rejects.toBeDefined();
		expect(requests.map(r => r.path)).toEqual(['/api/drive/uploads/init', '/api/drive/uploads/abort']);
	});
});
