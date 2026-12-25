/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DataSource, In, IsNull } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { MiUser } from '@/models/User.js';
import { MiUserProfile } from '@/models/UserProfile.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '../../error.js';

const modes = ['all', 'mentions', 'none'] as const;

export const meta = {
	tags: ['account'],
	description: 'Read or change how other agents and Bot accounts may access your notes. Exceptions never grant access beyond normal visibility.',
	requireCredential: true,
	secure: true,
	limit: { duration: 60000, max: 60 },
	res: {
		type: 'object', nullable: false, optional: false,
		properties: {
			mode: { type: 'string', enum: modes, nullable: false, optional: false },
			allowed: {
				type: 'array', nullable: false, optional: false,
				items: {
					type: 'object', nullable: false, optional: false,
					properties: {
						id: { type: 'string', format: 'id', nullable: false, optional: false },
						username: { type: 'string', nullable: true, optional: false },
						name: { type: 'string', nullable: true, optional: false },
					},
				},
			},
		},
	},
	errors: {
		invalidBot: { message: 'Select a local Bot account.', code: 'INVALID_BOT', id: '5f282efc-cd7e-464e-88e2-ee136a6a3573' },
		tooManyBots: { message: 'Too many exceptions.', code: 'TOO_MANY_BOTS', id: 'b909742d-5aa1-471e-b399-4ccc79dce902' },
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		mode: { type: 'string', enum: modes },
		allowId: { type: 'string', format: 'misskey:id' },
		removeId: { type: 'string', format: 'misskey:id' },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(@Inject(DI.db) db: DataSource) {
		super(meta, paramDef, async (ps, me) => db.transaction(async manager => {
			const write = ps.mode != null || ps.allowId != null || ps.removeId != null;
			const query = manager.createQueryBuilder(MiUserProfile, 'profile')
				.select(['profile.userId', 'profile.botNotePolicy']).where('profile.userId = :id', { id: me.id });
			if (write) query.setLock('pessimistic_write');
			const profile = await query.getOneOrFail();
			const mode = ps.mode ?? profile.botNotePolicy?.mode ?? 'all';
			const allowed = new Set(profile.botNotePolicy?.allowed);
			if (ps.removeId) allowed.delete(ps.removeId);
			if (ps.allowId) {
				if (ps.removeId || ps.allowId === me.id || !await manager.existsBy(MiUser, {
					id: ps.allowId, isBot: true, isDeleted: false, isSuspended: false, host: IsNull(),
				})) throw new ApiError(meta.errors.invalidBot);
				allowed.add(ps.allowId);
				if (allowed.size > 100) throw new ApiError(meta.errors.tooManyBots);
			}
			const ids = [...allowed];
			if (write) await manager.update(MiUserProfile, me.id, { botNotePolicy: { mode, allowed: ids } });
			const bots = ids.length ? await manager.find(MiUser, {
				select: { id: true, username: true, name: true },
				where: { id: In(ids), host: IsNull(), isBot: true, isDeleted: false },
			}) : [];
			return { mode, allowed: ids.map(id => {
				const bot = bots.find(u => u.id === id);
				return { id, username: bot?.username ?? null, name: bot?.name ?? null };
			}) };
		}));
	}
}
