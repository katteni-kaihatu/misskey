/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { uploadDriveFile, uploadPartSize } from '@/utility/drive-upload.js';

type Request = { path: string; body: FormData | string };
type Reply = { status: number; response?: unknown };
let requests: Request[];
let respond: (request: Request, xhr: RequestMock) => Reply | void;

class RequestMock {
	public upload: { onload?: () => void; onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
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
		const reply = respond(request, this);
		if (reply) this.finish(reply);
	}

	public finish(reply: Reply) {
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
		vi.restoreAllMocks();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	test('keeps the original single request on servers without upload sessions', async () => {
		respond = () => ({ status: 200, response: { id: 'small' } });
		await uploadDriveFile({ ...options(), file: new Blob(['small']) }, false);
		expect(requests.map(r => r.path)).toEqual(['/api/drive/files/create']);
		expect((requests[0].body as FormData).get('comment')).toBe('caption');
	});

	test('sends at most three parts at once, skips received ranges and waits for every reply', async () => {
		const size = 4 * uploadPartSize + 7;
		const input = { ...options(), file: new Blob([new Uint8Array(size)]) };
		const parts = new Map<number, RequestMock>();
		respond = ({ path, body }, xhr) => {
			if (path.endsWith('/init')) return { status: 200, response: { offset: 0, receivedOffsets: [uploadPartSize] } };
			if (path.endsWith('/part')) {
				parts.set(Number((body as FormData).get('offset')) / uploadPartSize, xhr);
				return;
			}
			return { status: 200, response: { id: 'parallel' } };
		};
		const upload = uploadDriveFile(input, true);
		await vi.waitFor(() => expect([...parts.keys()]).toEqual([0, 2, 3]));
		expect(input.onProgress).toHaveBeenCalledWith({ loaded: uploadPartSize, total: size });
		for (const index of [0, 2]) parts.get(index)!.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 2 });
		expect(input.onProgress).toHaveBeenLastCalledWith({ loaded: 2 * uploadPartSize, total: size });
		parts.get(3)!.finish({ status: 200, response: { offset: 0 } });
		await vi.waitFor(() => expect(parts.has(4)).toBe(true));
		parts.get(0)!.finish({ status: 200, response: { offset: size } });
		parts.get(4)!.finish({ status: 200, response: { offset: 0 } });
		await vi.waitFor(() => expect(input.onProgress).toHaveBeenLastCalledWith({ loaded: size - uploadPartSize / 2, total: size }));
		expect(requests.filter(r => r.path.endsWith('/complete'))).toHaveLength(0);
		parts.get(2)!.finish({ status: 200, response: { offset: 0 } });
		expect(await upload).toEqual({ id: 'parallel' });
		expect(input.onProgress).toHaveBeenLastCalledWith({ loaded: size, total: size });
		expect(requests.filter(r => r.path.endsWith('/complete'))).toHaveLength(1);
	});

	test('measures concurrent transfers without counting resumed bytes or pending responses', async () => {
		vi.useFakeTimers();
		const file = new Blob([new Uint8Array(5 * uploadPartSize)]);
		const parts: RequestMock[] = [];
		const started = Promise.withResolvers<void>();
		const onTransfer = vi.fn();
		respond = ({ path }, xhr) => {
			if (path.endsWith('/init')) return { status: 200, response: { offset: uploadPartSize, receivedOffsets: [3 * uploadPartSize] } };
			if (path.endsWith('/part')) {
				parts.push(xhr);
				if (parts.length === 3) started.resolve();
				return;
			}
			return { status: 200, response: { id: 'saved' } };
		};
		const upload = uploadDriveFile({ ...options(), file, onTransfer }, true);
		await started.promise;
		expect(onTransfer).toHaveBeenLastCalledWith({ active: 3, bytesPerSecond: null, secondsRemaining: null });
		for (const xhr of parts.slice(0, 2)) xhr.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 4 });
		await vi.advanceTimersByTimeAsync(500);
		expect(onTransfer).toHaveBeenLastCalledWith({ active: 3, bytesPerSecond: uploadPartSize, secondsRemaining: 3 });
		parts[0].upload.onload!();
		expect(onTransfer).toHaveBeenLastCalledWith({ active: 2, bytesPerSecond: uploadPartSize, secondsRemaining: 2 });
		parts[1].upload.onload!();
		parts[2].upload.onload!();
		expect(onTransfer).toHaveBeenLastCalledWith(null);
		for (const xhr of parts) xhr.finish({ status: 200, response: { offset: file.size } });
		expect(await upload).toEqual({ id: 'saved' });
		expect(vi.getTimerCount()).toBe(0);
	});

	test('stops other parts on failure without cancelling the resumable upload', async () => {
		const parts: RequestMock[] = [];
		respond = ({ path }, xhr) => {
			if (path.endsWith('/init')) return { status: 200, response: { offset: 0, receivedOffsets: [] } };
			parts.push(xhr);
			return;
		};
		const upload = uploadDriveFile(options(), true);
		await vi.waitFor(() => expect(parts).toHaveLength(2));
		const aborted = vi.spyOn(parts[1], 'abort');
		parts[0].finish({ status: 429 });
		await expect(upload).rejects.toMatchObject({ status: 429 });
		expect(aborted).toHaveBeenCalledTimes(1);
		expect(requests.map(r => r.path.split('/').at(-1))).toEqual(['init', 'part', 'part']);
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
		for (const field of ['uploadId', 'offset']) {
			expect((requests[1].body as FormData).get(field)).toBe((requests[2].body as FormData).get(field));
		}
	});

	test('retries a stalled small file and a lost completion response with the same ID', async () => {
		vi.useFakeTimers();
		const parts: RequestMock[] = [];
		let completions = 0;
		const started = Promise.withResolvers<void>();
		const onRecovery = vi.fn();
		const onTransfer = vi.fn();
		respond = ({ path }, xhr) => {
			if (path.endsWith('/init')) return { status: 200, response: { offset: 0, receivedOffsets: [] } };
			if (path.endsWith('/part')) {
				parts.push(xhr);
				started.resolve();
				if (parts.length < 3) return;
				return { status: 200, response: { offset: 3 } };
			}
			return ++completions === 1 ? { status: 0 } : { status: 200, response: { id: 'saved' } };
		};
		const upload = uploadDriveFile({ ...options(), file: new Blob(['abc']), onRecovery, onTransfer }, true);
		await started.promise;
		const stalled = vi.spyOn(parts[0], 'abort');
		parts[0].upload.onprogress!({ lengthComputable: true, loaded: 2, total: 3 });
		await vi.advanceTimersByTimeAsync(2999);
		expect(onTransfer).toHaveBeenLastCalledWith({ active: 1, bytesPerSecond: 0, secondsRemaining: null });
		expect(stalled).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(stalled).toHaveBeenCalledOnce();
		expect(onTransfer).toHaveBeenLastCalledWith(null);
		await vi.advanceTimersByTimeAsync(500);
		expect(parts).toHaveLength(2);
		expect(onTransfer).toHaveBeenLastCalledWith({ active: 1, bytesPerSecond: null, secondsRemaining: null });
		await vi.advanceTimersByTimeAsync(1900);
		parts[1].upload.onprogress!({ lengthComputable: true, loaded: 1, total: 3 });
		await vi.advanceTimersByTimeAsync(100);
		expect(onTransfer).toHaveBeenLastCalledWith({ active: 1, bytesPerSecond: 0.5, secondsRemaining: 4 });
		await vi.advanceTimersByTimeAsync(2000);
		expect(parts).toHaveLength(2);
		parts[1].upload.onprogress!({ lengthComputable: true, loaded: 1, total: 3 });
		await vi.advanceTimersByTimeAsync(2500);
		expect(await upload).toEqual({ id: 'saved' });
		expect(parts).toHaveLength(3);
		expect(completions).toBe(2);
		expect(onRecovery).toHaveBeenCalledWith(2);
		const ids = requests.map(({ body }) => typeof body === 'string' ? JSON.parse(body).uploadId : body.get('uploadId'));
		expect(new Set(ids).size).toBe(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	test('waits for connectivity and allows cancellation while offline', async () => {
		const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		const onRecovery = vi.fn();
		const input = { ...options(), file: new Blob(['abc']), onRecovery };
		respond = ({ path }) => {
			if (path.endsWith('/init')) return { status: 200, response: { offset: 0 } };
			if (path.endsWith('/part')) return { status: 200, response: { offset: 3 } };
			return { status: 200, response: { id: 'saved' } };
		};
		const upload = uploadDriveFile(input, true);
		await vi.waitFor(() => expect(onRecovery).toHaveBeenCalledWith('offline'));
		expect(requests).toHaveLength(0);
		online.mockReturnValue(true);
		window.dispatchEvent(new Event('online'));
		expect(await upload).toEqual({ id: 'saved' });
		onRecovery.mockClear();
		online.mockReturnValue(false);
		const controller = new AbortController();
		const cancelled = uploadDriveFile({ ...input, signal: controller.signal }, true);
		await vi.waitFor(() => expect(onRecovery).toHaveBeenCalledWith('offline'));
		controller.abort();
		await expect(cancelled).rejects.toBe(controller.signal.reason);
		expect(requests.at(-1)?.path).toMatch(/abort$/);
	});

	test('stops after five retries and keeps the session for manual resume', async () => {
		vi.useFakeTimers();
		respond = () => ({ status: 503 });
		const upload = uploadDriveFile({ ...options(), file: new Blob(['abc']) }, true);
		const rejected = expect(upload).rejects.toMatchObject({ status: 503 });
		await vi.waitFor(() => expect(requests).toHaveLength(1));
		await vi.runAllTimersAsync();
		await rejected;
		expect(requests).toHaveLength(6);
		expect(requests.every(r => r.path.endsWith('/init'))).toBe(true);
	});

	test('pauses even the final retry on disconnect and waits separately for the server reply', async () => {
		vi.useFakeTimers();
		const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
		const onRecovery = vi.fn();
		const parts: RequestMock[] = [];
		respond = ({ path }, xhr) => {
			if (path.endsWith('/init')) return { status: 200, response: { offset: 0, receivedOffsets: [] } };
			if (path.endsWith('/part')) {
				parts.push(xhr);
				if (parts.length <= 5) return { status: 503 };
				return;
			}
			return { status: 200, response: { id: 'saved' } };
		};
		const upload = uploadDriveFile({ ...options(), file: new Blob(['abc']), onRecovery }, true);
		await vi.waitFor(() => expect(parts).toHaveLength(1));
		await vi.advanceTimersByTimeAsync(15500);
		expect(parts).toHaveLength(6);
		online.mockReturnValue(false);
		window.dispatchEvent(new Event('offline'));
		await vi.advanceTimersByTimeAsync(0);
		expect(onRecovery).toHaveBeenLastCalledWith('offline');
		await vi.advanceTimersByTimeAsync(60000);
		expect(parts).toHaveLength(6);
		expect(onRecovery).toHaveBeenLastCalledWith('offline');
		online.mockReturnValue(true);
		window.dispatchEvent(new Event('online'));
		await vi.advanceTimersByTimeAsync(1);
		parts[6].upload.onload!();
		await vi.advanceTimersByTimeAsync(20000);
		parts[6].finish({ status: 200, response: { offset: 3 } });
		expect(await upload).toEqual({ id: 'saved' });
	});

	test.each<[number, boolean]>([[7, false], [8, false], [16, true], [24, false]])('adapts concurrency only from 64 MiB up (%i parts, plateau %s)', async (count, plateau) => {
		const file = new Blob([new Uint8Array(count * uploadPartSize)]);
		let clock = 0;
		vi.spyOn(performance, 'now').mockImplementation(() => clock);
		const active: RequestMock[] = [];
		respond = ({ path }, xhr) => {
			if (path.endsWith('/init')) return { status: 200, response: { offset: 0, receivedOffsets: [] } };
			if (path.endsWith('/part')) {
				active.push(xhr);
				return;
			}
			return { status: 200, response: { id: 'saved' } };
		};
		const upload = uploadDriveFile({ ...options(), file }, true);
		await vi.waitFor(() => expect(active).toHaveLength(3), { timeout: 5000 });
		for (let i = 0; i < count; i++) {
			const limit = count < 8 || i < 3 || (plateau && i >= 7) ? 3 : i < 7 ? 4 : i < 12 ? 5 : 6;
			expect(active.length).toBe(Math.min(limit, count - i));
			clock += plateau ? 1000 : 3000 / limit;
			active.shift()!.finish({ status: 200, response: { offset: (i + 1) * uploadPartSize } });
			await new Promise(resolve => window.setTimeout(resolve, 0));
		}
		expect(await upload).toEqual({ id: 'saved' });
	});

	test('drains healthy transfers after a stall, retries only the missing part and continues serially', async () => {
		vi.useFakeTimers();
		const file = new Blob([new Uint8Array(5 * uploadPartSize)]);
		const parts: RequestMock[] = [];
		const offsets: number[] = [];
		respond = ({ path, body }, xhr) => {
			if (path.endsWith('/init')) return { status: 200, response: { offset: 0, receivedOffsets: [] } };
			if (path.endsWith('/part')) {
				parts.push(xhr);
				offsets.push(Number((body as FormData).get('offset')) / uploadPartSize);
				return;
			}
			return { status: 200, response: { id: 'saved' } };
		};
		const upload = uploadDriveFile({ ...options(), file }, true);
		await vi.waitFor(() => expect(parts).toHaveLength(3));
		parts[0].finish({ status: 0 });
		await vi.advanceTimersByTimeAsync(1);
		parts[1].finish({ status: 200, response: { offset: 0 } });
		parts[2].finish({ status: 200, response: { offset: 0 } });
		await vi.advanceTimersByTimeAsync(500);
		expect(offsets).toEqual([0, 1, 2, 0]);
		for (let i = 3; i <= 5; i++) {
			expect(parts).toHaveLength(i + 1);
			parts[i].finish({ status: 200, response: { offset: i * uploadPartSize } });
			await vi.advanceTimersByTimeAsync(1);
		}
		expect(await upload).toEqual({ id: 'saved' });
		expect(offsets).toEqual([0, 1, 2, 0, 3, 4]);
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
