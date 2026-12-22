/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { entities } from 'misskey-js';
import { DriveUploadMeter } from '@/utility/drive-upload-meter.js';
import type { UploadTransfer } from '@/utility/drive-upload-meter.js';

export const uploadPartSize = 8 * 1024 * 1024;
const defaultParallelParts = 3;
const adaptiveThreshold = 64 * 1024 * 1024;
const maxParallelParts = 6;
export const maxUploadRetries = 5;
const stallTimeout = 3000;
export type UploadRecovery = 'offline' | number | null;
const lifetime = 24 * 60 * 60 * 1000;
const storagePrefix = 'drive-upload:';

type UploadOptions = {
	url: string;
	userId: string;
	token: string;
	file: Blob;
	autoName?: boolean;
	metadata: {
		name: string;
		folderId?: string | null;
		isSensitive: boolean;
		comment?: string | null;
		force: boolean;
	};
	signal: AbortSignal;
	onRecovery?: (state: UploadRecovery) => void;
	onTransfer?: (transfer: UploadTransfer | null) => void;
	onProgress?: (ctx: { total: number; loaded: number }) => void;
};

export class DriveUploadError extends Error {
	constructor(public status: number, public code?: string, message?: string) {
		super(message);
	}
}

function send<T>(url: string, body: FormData | string, signal: AbortSignal, progress?: (fraction: number) => void): Promise<T> {
	return new Promise((resolve, reject) => {
		signal.throwIfAborted();
		const xhr = new XMLHttpRequest();
		xhr.open('POST', url);
		xhr.responseType = 'json';
		let timer: number | undefined;
		const abort = () => xhr.abort();
		const armTimer = (ms: number) => {
			window.clearTimeout(timer);
			timer = window.setTimeout(abort, ms);
		};
		if (typeof body === 'string') {
			xhr.timeout = url.endsWith('/complete') ? 5 * 60 * 1000 : 30000;
			xhr.setRequestHeader('Content-Type', 'application/json');
		} else {
			// Measure inactivity per request, including the wait for the first byte.
			let last = 0;
			armTimer(stallTimeout);
			xhr.upload.onprogress = ev => {
				if (ev.loaded <= last) return;
				last = ev.loaded;
				armTimer(stallTimeout);
				if (ev.lengthComputable && ev.total) progress?.(ev.loaded / ev.total);
			};
			// Once the body is sent, allow time for the server to respond.
			xhr.upload.onload = () => {
				armTimer(url.endsWith('/part') ? 30000 : 5 * 60 * 1000);
				progress?.(1);
			};
		}
		const cleanup = () => {
			window.clearTimeout(timer);
			window.removeEventListener('offline', abort);
			signal.removeEventListener('abort', abort);
		};
		signal.addEventListener('abort', abort, { once: true });
		window.addEventListener('offline', abort, { once: true });
		xhr.onloadend = cleanup;
		xhr.onload = () => {
			if (xhr.status === 204 || (xhr.status === 200 && xhr.response != null)) {
				resolve(xhr.response);
			} else {
				reject(new DriveUploadError(xhr.status, xhr.response?.error?.code, xhr.response?.error?.message));
			}
		};
		xhr.onabort = () => reject(signal.aborted ? signal.reason : new DriveUploadError(0));
		xhr.onerror = xhr.ontimeout = () => reject(new DriveUploadError(0));
		try {
			xhr.send(body);
		} catch (err) {
			cleanup();
			reject(err);
		}
	});
}

function retryable(err: unknown): boolean {
	return err instanceof DriveUploadError && (err.status === 0 || err.status >= 500 || err.code === 'UPLOAD_BUSY');
}

function isOffline(): boolean {
	return navigator.onLine === false;
}

function waitForRetry(signal: AbortSignal, delay?: number): Promise<void> {
	return new Promise((resolve, reject) => {
		signal.throwIfAborted();
		let timer: number | undefined;
		const done = () => {
			window.clearTimeout(timer);
			window.removeEventListener('online', done);
			window.removeEventListener('offline', done);
			signal.removeEventListener('abort', done);
			if (signal.aborted) reject(signal.reason);
			else resolve();
		};
		signal.addEventListener('abort', done, { once: true });
		if (delay == null) window.addEventListener('online', done, { once: true });
		else {
			window.addEventListener('offline', done, { once: true });
			timer = window.setTimeout(done, delay);
		}
	});
}

class UploadConnection {
	public limit = defaultParallelParts;
	private completed = 0;
	private started = performance.now();
	private previousRate = 0;
	private probing = true;

	constructor(private options: UploadOptions) {}

	public slowDown(): void {
		this.limit = 1;
		this.completed = 0;
		this.previousRate = 0;
		this.probing = true;
	}

	public recordSuccess(): void {
		if (this.options.file.size < adaptiveThreshold || !this.probing) return;
		if (++this.completed < Math.max(3, this.limit)) return;
		const now = performance.now();
		const rate = this.completed / Math.max(1, now - this.started);
		// Compare aggregate throughput across windows of full-size parts. Undo an
		// extra connection if it did not improve throughput by at least 10%.
		if (this.previousRate && rate < this.previousRate * 1.1) {
			this.limit = Math.max(1, this.limit - 1);
			this.probing = false;
		} else if (this.limit < maxParallelParts) {
			this.limit++;
		} else {
			this.probing = false;
		}
		this.previousRate = rate;
		this.completed = 0;
		this.started = now;
	}

	public startWindow(): void {
		this.started = performance.now();
		this.completed = 0;
	}

	public async retry<T>(request: () => Promise<T>, attempt = 0): Promise<T> {
		const { signal, onRecovery } = this.options;
		for (;;) {
			signal.throwIfAborted();
			if (attempt && !isOffline()) {
				onRecovery?.(attempt);
				await waitForRetry(signal, 500 * 2 ** (attempt - 1));
			}
			while (isOffline()) {
				this.slowDown();
				onRecovery?.('offline');
				await waitForRetry(signal);
				onRecovery?.(attempt || null);
			}
			try {
				const result = await request();
				onRecovery?.(null);
				return result;
			} catch (err) {
				if (!retryable(err)) throw err;
				this.slowDown();
				if (!isOffline()) {
					if (attempt >= maxUploadRetries) throw err;
					attempt++;
				}
			}
		}
	}
}

// Hash one part at a time. File name, size and mtime alone cannot identify a resumed file.
async function storageKey({ userId, file, metadata, signal, autoName }: UploadOptions): Promise<string> {
	const hashes = [];
	for (let offset = 0; offset < file.size; offset += uploadPartSize) {
		signal.throwIfAborted();
		const bytes = await file.slice(offset, offset + uploadPartSize).arrayBuffer();
		hashes.push(...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
	}
	const descriptor = new TextEncoder().encode(JSON.stringify([userId, autoName ? { ...metadata, name: null } : metadata, file.size, hashes]));
	const digest = await crypto.subtle.digest('SHA-256', descriptor);
	return storagePrefix + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

const pending = new Map<string, { id: string; expires: number }>();

function remember(key: string): string {
	for (const [entry, record] of pending) {
		if (record.expires <= Date.now()) pending.delete(entry);
	}
	let id: string = pending.get(key)?.id ?? crypto.randomUUID();
	try {
		const record = JSON.parse(localStorage.getItem(key) ?? 'null');
		if (record?.expires > Date.now() && typeof record.id === 'string') id = record.id;
		for (const entry of Object.keys(localStorage)) {
			if (!entry.startsWith(storagePrefix)) continue;
			const saved = JSON.parse(localStorage.getItem(entry) ?? 'null');
			if (!(saved?.expires > Date.now())) localStorage.removeItem(entry);
		}
		localStorage.setItem(key, JSON.stringify({ id, expires: Date.now() + lifetime }));
	} catch {
		// Storage may be disabled. Keep the session available for retries in this tab.
	}
	pending.set(key, { id, expires: Date.now() + lifetime });
	return id;
}

function forget(key: string): void {
	pending.delete(key);
	try {
		localStorage.removeItem(key);
	} catch {
		// Storage is optional.
	}
}

type UploadState = { offset: number; receivedOffsets?: number[] };

type Part = { offset: number; sent: number; retry: boolean };
type PartResult = { part: Part; offset: number } | { part: Part; error: unknown };

async function uploadParts(options: UploadOptions, uploadId: string, state: UploadState, connection: UploadConnection): Promise<void> {
	const { file, token, url, signal, onProgress, onRecovery } = options;
	const validOffset = (n: number) => Number.isSafeInteger(n) && n >= 0 && n < file.size && n % uploadPartSize === 0;
	if (state.offset !== file.size && !validOffset(state.offset)) throw new DriveUploadError(400);
	const received = new Set(state.receivedOffsets);
	let loaded = state.offset;
	for (const offset of received) {
		if (!validOffset(offset) || offset <= state.offset) throw new DriveUploadError(400);
		loaded += Math.min(uploadPartSize, file.size - offset);
	}
	const report = () => onProgress?.({ total: file.size, loaded });
	report();
	const meter = new DriveUploadMeter(file.size - loaded, options.onTransfer);

	const stop = new AbortController();
	const partSignal = AbortSignal.any([signal, stop.signal]);
	const queue: Part[] = [];
	for (let offset = state.offset; offset < file.size; offset += uploadPartSize) {
		if (!received.has(offset)) queue.push({ offset, sent: 0, retry: false });
	}
	const active = new Map<number, Promise<PartResult>>();
	let acknowledged = state.offset;

	async function sendPart(part: Part): Promise<PartResult> {
		const chunk = file.slice(part.offset, part.offset + uploadPartSize);
		const form = new FormData();
		form.append('i', token);
		form.append('uploadId', uploadId);
		form.append('offset', String(part.offset));
		form.append('file', chunk, 'part');
		const progress = (fraction: number) => {
			// Retries start from byte zero. Do not count the same bytes twice.
			const bytes = Math.floor(chunk.size * fraction);
			if (bytes <= part.sent || partSignal.aborted) return;
			loaded += bytes - part.sent;
			part.sent = bytes;
			report();
		};
		try {
			const result = await meter.track(chunk.size, progress, update =>
				send<{ offset: number }>(url + '/drive/uploads/part', form, partSignal, update));
			return { part, offset: result.offset };
		} catch (error) {
			return { part, error };
		}
	}

	connection.startWindow();
	try {
		while (queue.length || active.size) {
			partSignal.throwIfAborted();
			// A failed part goes first once healthy in-flight transfers have finished.
			if (!active.size && (queue[0].retry || isOffline())) {
				const part = queue.shift()!;
				const offset = await connection.retry(async () => {
					const result = await sendPart(part);
					if ('error' in result) throw result.error;
					return result.offset;
				}, part.retry ? 1 : 0);
				if (offset !== file.size && !validOffset(offset)) throw new DriveUploadError(400);
				acknowledged = Math.max(acknowledged, offset);
				connection.startWindow();
				continue;
			}
			// Older servers omit receivedOffsets and require contiguous writes.
			const limit = state.receivedOffsets == null ? 1 : connection.limit;
			while (queue.length && active.size < limit && !queue[0].retry) {
				const part = queue.shift()!;
				active.set(part.offset, sendPart(part));
			}
			const result = await Promise.race(active.values());
			active.delete(result.part.offset);
			if ('error' in result) {
				if (!retryable(result.error)) throw result.error;
				connection.slowDown();
				result.part.retry = true;
				queue.unshift(result.part);
				onRecovery?.(isOffline() ? 'offline' : 1);
				continue;
			}
			if (result.offset !== file.size && !validOffset(result.offset)) throw new DriveUploadError(400);
			acknowledged = Math.max(acknowledged, result.offset);
			if (!queue[0]?.retry) connection.recordSuccess();
		}
	} finally {
		stop.abort();
	}
	if (acknowledged !== file.size) throw new DriveUploadError(400);
}

export async function uploadDriveFile(options: UploadOptions, resumable: boolean): Promise<entities.DriveFile> {
	const { url, file, token, metadata, signal, onProgress } = options;
	const report = (loaded: number) => onProgress?.({ total: file.size, loaded });
	if (!resumable) {
		const form = new FormData();
		form.append('i', token);
		form.append('file', file);
		for (const [key, value] of Object.entries(metadata)) {
			if (value != null) form.append(key, String(value));
		}
		const meter = new DriveUploadMeter(file.size, options.onTransfer);
		return meter.track(file.size, fraction => report(Math.floor(fraction * file.size)), update =>
			send<entities.DriveFile>(url + '/drive/files/create', form, signal, update));
	}

	const key = await storageKey(options);
	signal.throwIfAborted();
	const uploadId = remember(key);
	const base = url + '/drive/uploads/';
	const json = (extra: object) => JSON.stringify({ i: token, uploadId, ...extra });
	const cancel = () => {
		forget(key);
		void send(base + 'abort', json({}), new AbortController().signal).catch(() => {
			// The server also expires abandoned uploads.
		});
	};
	signal.addEventListener('abort', cancel, { once: true });
	try {
		const connection = new UploadConnection(options);
		const state = await connection.retry(() => send<UploadState>(base + 'init', json({ size: file.size }), signal));
		await uploadParts(options, uploadId, state, connection);
		const result = await connection.retry(() => send<entities.DriveFile>(base + 'complete', json(metadata), signal));
		forget(key);
		return result;
	} catch (err) {
		if (err instanceof DriveUploadError && err.status >= 400 && err.status < 500 && err.status !== 429 && err.code !== 'UPLOAD_BUSY') cancel();
		throw err;
	} finally {
		signal.removeEventListener('abort', cancel);
	}
}
