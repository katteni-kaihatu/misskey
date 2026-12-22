/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { entities } from 'misskey-js';

export const uploadPartSize = 8 * 1024 * 1024;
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
		if (url.endsWith('/drive/uploads/part')) xhr.timeout = 5 * 60 * 1000;
		else if (typeof body === 'string') xhr.timeout = url.endsWith('/complete') ? 5 * 60 * 1000 : 30000;
		if (typeof body === 'string') xhr.setRequestHeader('Content-Type', 'application/json');
		if (progress) xhr.upload.onprogress = ev => {
			if (ev.lengthComputable && ev.total) progress(ev.loaded / ev.total);
		};
		const abort = () => xhr.abort();
		signal.addEventListener('abort', abort, { once: true });
		xhr.onloadend = () => signal.removeEventListener('abort', abort);
		xhr.onload = () => {
			if (xhr.status === 204 || (xhr.status === 200 && xhr.response != null)) {
				resolve(xhr.response);
			} else {
				reject(new DriveUploadError(xhr.status, xhr.response?.error?.code, xhr.response?.error?.message));
			}
		};
		xhr.onabort = () => reject(signal.reason);
		xhr.onerror = xhr.ontimeout = () => reject(new DriveUploadError(0));
		xhr.send(body);
	});
}

async function retry<T>(signal: AbortSignal, request: () => Promise<T>): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		signal.throwIfAborted();
		try {
			return await request();
		} catch (err) {
			if (attempt >= 3 || !(err instanceof DriveUploadError) ||
				(err.status !== 0 && err.status < 500 && err.code !== 'UPLOAD_BUSY')) throw err;
			await new Promise(resolve => window.setTimeout(resolve, 500 * 2 ** attempt));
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
		return send(url + '/drive/files/create', form, signal, fraction => report(Math.floor(fraction * file.size)));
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
		let { offset } = await retry(signal, () => send<{ offset: number }>(base + 'init', json({ size: file.size }), signal));
		if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.size) throw new DriveUploadError(400);
		report(offset);
		while (offset < file.size) {
			const chunk = file.slice(offset, offset + uploadPartSize);
			const form = new FormData();
			form.append('i', token);
			form.append('uploadId', uploadId);
			form.append('offset', String(offset));
			form.append('file', chunk, 'part');
			const result = await retry(signal, () => send<{ offset: number }>(base + 'part', form, signal,
				fraction => report(offset + Math.floor(chunk.size * fraction))));
			if (!Number.isSafeInteger(result.offset) || result.offset < offset + chunk.size || result.offset > file.size) {
				throw new DriveUploadError(400);
			}
			offset = result.offset;
			report(offset);
		}
		const result = await retry(signal, () => send<entities.DriveFile>(base + 'complete', json(metadata), signal));
		forget(key);
		return result;
	} catch (err) {
		if (err instanceof DriveUploadError && err.status >= 400 && err.status < 500 && err.status !== 429 && err.code !== 'UPLOAD_BUSY') cancel();
		throw err;
	} finally {
		signal.removeEventListener('abort', cancel);
	}
}
