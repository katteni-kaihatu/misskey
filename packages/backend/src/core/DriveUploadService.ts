/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import { MAX_DRIVE_UPLOAD_SIZE } from '@/const.js';
import { acquireDistributedLock } from '@/misc/distributed-lock.js';
import type { MiLocalUser } from '@/models/User.js';
import { DriveFileEntityService } from './entities/DriveFileEntityService.js';
import { RoleService } from './RoleService.js';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

export const UPLOAD_PART_SIZE = 8 * 1024 * 1024;
const lifetime = 24 * 60 * 60 * 1000;
const maxSessions = 3;

type Session = {
	size: number;
	// First missing byte, followed by sorted part offsets beyond that gap.
	offset: number;
	receivedOffsets?: number[];
	updated: number;
	fileId?: string;
};

export class UploadError extends Error {
	constructor(public readonly reason: 'INVALID_UPLOAD' | 'TOO_LARGE' | 'NO_SPACE' | 'BUSY') {
		super(reason);
	}
}

function hash(value: string): string {
	return createHash('sha256').update(value).digest('hex');
}

@Injectable()
export class DriveUploadService implements OnModuleInit, OnApplicationShutdown {
	private readonly root: string;
	private timer?: NodeJS.Timeout;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.redis) private redis: Redis.Redis,
		private roles: RoleService,
		private files: DriveFileEntityService,
	) {
		this.root = config.driveUploadDir ?? join(tmpdir(), 'misskey-uploads-' + hash(config.url));
	}

	public onModuleInit(): void {
		this.timer = setInterval(() => {
			void this.sweep().catch(err => console.error('Failed to expire Drive uploads', err));
		}, 60 * 60 * 1000).unref();
	}

	public onApplicationShutdown(): void {
		clearInterval(this.timer);
	}

	private async ensureDirectory(dir: string): Promise<void> {
		await fs.mkdir(dir, { recursive: true, mode: 0o700 });
		const info = await fs.lstat(dir);
		if (!info.isDirectory() || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o022) !== 0))) {
			throw new Error('Unsafe driveUploadDir');
		}
	}

	// Serialize quota reservations, writes and finalization across web workers.
	private async locked<T>(owner: string, run: (dir: string) => Promise<T>): Promise<T> {
		// Six parallel parts can finish at once. Allow up to five seconds for the
		// preceding writes, with staggered retries to avoid lockstep contention.
		const unlock = await acquireDistributedLock(this.redis, 'drive-upload:' + owner, 30 * 60 * 1000, 100, 30 + Math.floor(Math.random() * 21))
			.catch(() => { throw new UploadError('BUSY'); });
		try {
			await this.ensureDirectory(this.root);
			const dir = join(this.root, owner);
			await this.ensureDirectory(dir);
			return await run(dir);
		} finally {
			await unlock();
		}
	}

	private async read(path: string): Promise<Session | null> {
		try {
			const state: Session = JSON.parse(await fs.readFile(path + '.json', 'utf8'));
			if (state.updated + lifetime <= Date.now()) {
				await this.remove(path);
				return null;
			}
			// Never extend missing bytes with zeros after a crash or temp directory cleanup.
			const last = state.receivedOffsets?.at(-1);
			const end = last == null ? state.offset : Math.min(last + UPLOAD_PART_SIZE, state.size);
			if (!state.fileId && end > 0) {
				const data = await fs.stat(path + '.data').catch(err => {
					if (err.code !== 'ENOENT') throw err;
					return null;
				});
				if (!data || data.size < end) {
					await this.remove(path);
					return null;
				}
			}
			return state;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
			throw err;
		}
	}

	private async save(path: string, state: Session): Promise<void> {
		state.updated = Date.now();
		await fs.writeFile(path + '.tmp', JSON.stringify(state), { mode: 0o600 });
		await fs.rename(path + '.tmp', path + '.json');
	}

	private async remove(path: string): Promise<void> {
		for (const suffix of ['.data', '.tmp', '.json']) await fs.rm(path + suffix, { force: true });
	}

	public async sweep(): Promise<void> {
		await this.ensureDirectory(this.root);
		const owners = await fs.readdir(this.root);
		for (const owner of owners) {
			if (!/^[a-f0-9]{64}$/.test(owner)) continue;
			await this.locked(owner, async dir => {
				const entries = await fs.readdir(dir);
				for (const id of new Set(entries.map(name => name.split('.')[0]))) {
					if (!/^[a-f0-9]{64}$/.test(id)) continue;
					const path = join(dir, id);
					const state = await this.read(path);
					if (!state) await this.remove(path);
					else if (state.fileId) await fs.rm(path + '.data', { force: true });
				}
				if ((await fs.readdir(dir)).length === 0) await fs.rmdir(dir);
			}).catch(err => {
				if (!(err instanceof UploadError) && err.code !== 'ENOENT') console.error('Drive upload cleanup failed', err);
			});
		}
	}

	private async checkSize(user: MiLocalUser, size: number): Promise<number> {
		const policies = await this.roles.getUserPolicies(user.id);
		if (size > Math.min(MAX_DRIVE_UPLOAD_SIZE, this.config.maxDriveUploadSize ?? this.config.maxFileSize, policies.maxFileSizeMb * 1024 * 1024)) {
			throw new UploadError('TOO_LARGE');
		}
		return policies.driveCapacityMb * 1024 * 1024;
	}

	// The opaque client ID is scoped to the authenticated account and access token.
	private path(dir: string, tokenId: string | undefined, id: string): string {
		return join(dir, hash(JSON.stringify([tokenId, id])));
	}

	public async init(user: MiLocalUser, tokenId: string | undefined, id: string, size: number) {
		return this.locked(hash(user.id), async dir => {
			const path = this.path(dir, tokenId, id);
			const current = await this.read(path);
			if (current && current.size !== size) throw new UploadError('INVALID_UPLOAD');
			const capacity = await this.checkSize(user, size);
			if (current) {
				await this.save(path, current);
				return { offset: current.offset, receivedOffsets: current.receivedOffsets ?? [] };
			}
			let reserved = 0;
			let active = 0;
			for (const name of await fs.readdir(dir)) {
				if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
				const session = await this.read(join(dir, name.slice(0, -5)));
				if (session && !session.fileId) {
					reserved += session.size;
					active++;
				}
			}
			if (active >= maxSessions || reserved + size + await this.files.calcDriveUsageOf(user) > capacity) {
				throw new UploadError('NO_SPACE');
			}
			await this.save(path, { size, offset: 0, updated: Date.now() });
			return { offset: 0, receivedOffsets: [] };
		});
	}

	public async part(user: MiLocalUser, tokenId: string | undefined, id: string, offset: number, source: string) {
		return this.locked(hash(user.id), async dir => {
			const path = this.path(dir, tokenId, id);
			const state = await this.read(path);
			if (!state || state.fileId || offset < 0 || offset >= state.size || offset % UPLOAD_PART_SIZE !== 0) {
				throw new UploadError('INVALID_UPLOAD');
			}
			const length = Math.min(UPLOAD_PART_SIZE, state.size - offset);
			if ((await fs.stat(source)).size !== length) throw new UploadError('INVALID_UPLOAD');
			const received = state.receivedOffsets ??= [];
			// A retry must never overwrite a part that has already been acknowledged.
			if (offset < state.offset || received.includes(offset)) return { offset: state.offset };
			const disk = await fs.statfs(dir);
			if (disk.bavail * disk.bsize < length + 256 * 1024 * 1024) throw new UploadError('NO_SPACE');
			// The multipart bodies arrive concurrently. Only commit their ranges under the owner lock.
			const data = await fs.open(path + '.data', state.offset || received.length ? 'r+' : 'w+', 0o600);
			try {
				const bytes = await fs.readFile(source);
				let written = 0;
				while (written < length) {
					const { bytesWritten } = await data.write(bytes, written, length - written, offset + written);
					if (!bytesWritten) throw new Error('Failed to write Drive upload part');
					written += bytesWritten;
				}
			} finally {
				await data.close();
			}
			received.push(offset);
			received.sort((a, b) => a - b);
			while (received[0] === state.offset) {
				received.shift();
				state.offset = Math.min(state.offset + UPLOAD_PART_SIZE, state.size);
			}
			await this.save(path, state);
			return { offset: state.offset };
		});
	}

	public async complete(user: MiLocalUser, tokenId: string | undefined, id: string, create: (path: string) => Promise<string>) {
		return this.locked(hash(user.id), async dir => {
			const path = this.path(dir, tokenId, id);
			const state = await this.read(path);
			if (!state || state.offset !== state.size) throw new UploadError('INVALID_UPLOAD');
			if (state.fileId) return state.fileId;
			await this.checkSize(user, state.size);
			if ((await fs.stat(path + '.data')).size !== state.size) throw new UploadError('INVALID_UPLOAD');
			state.fileId = await create(path + '.data');
			await this.save(path, state);
			await fs.rm(path + '.data', { force: true });
			return state.fileId;
		});
	}

	public async abort(user: MiLocalUser, tokenId: string | undefined, id: string): Promise<void> {
		await this.locked(hash(user.id), async dir => {
			const path = this.path(dir, tokenId, id);
			if (!(await this.read(path))?.fileId) await this.remove(path);
		});
	}
}
