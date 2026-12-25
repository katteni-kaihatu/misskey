/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { AgentService } from '@/core/AgentService.js';
import { AgentError } from '@/core/agent-protocol.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '../../error.js';

const str = { type: 'string', nullable: false, optional: false } as const;
const optionalStr = { ...str, optional: true } as const;
const list = { type: 'array', items: str, optional: true, nullable: false } as const;
const flag = { type: 'boolean', optional: false, nullable: false } as const;
const person = { id: str, name: str, icon: str, avatar: optionalStr } as const;

export const meta = {
	tags: ['account'],
	description: 'Manage owned AI agents, consent, private deliveries, publication reviews, questions and viewer mutes.',
	requireCredential: true,
	secure: true,
	limit: { duration: 60000, max: 60 },
	res: {
		type: 'object',
		properties: {
			available: { ...flag, optional: true }, enabled: { ...flag, optional: true }, questions: { ...flag, optional: true }, legacyInbox: { ...flag, optional: true },
			muteLabels: { type: 'array', optional: true, nullable: false, items: {
				type: 'object', properties: { target: str, name: str },
			} },
			redirect: optionalStr, noteId: optionalStr, icons: list, scopes: list, mutes: list,
			review: {
				type: 'object', optional: true, nullable: false, properties: {
					client: { type: 'object', optional: false, nullable: false, properties: { id: str, name: str, redirect: str, isolated: flag } },
					scopes: { ...list, optional: false }, name: optionalStr, avatar: optionalStr,
				},
			},
			agents: {
				type: 'array', optional: true, nullable: false, items: {
					type: 'object', properties: {
						...person, botUsername: optionalStr, username: optionalStr, state: optionalStr, policy: optionalStr, expiresAt: optionalStr, lastUsedAt: optionalStr, client: optionalStr,
						settings: { type: 'object', optional: true, nullable: false, properties: {
							name: str, icon: str, avatar: optionalStr, notify: flag, review: flag, thirdParty: flag, scopes: { ...list, optional: false },
						} },
					},
				},
			},
			items: {
				type: 'array', optional: true, nullable: false, items: {
					type: 'object', properties: {
						id: str, actor: optionalStr, username: optionalStr, noteId: optionalStr, text: optionalStr, createdAt: str, read: flag, visibility: optionalStr, mentionId: optionalStr, recipient: optionalStr,
						images: {
							type: 'array', optional: true, nullable: false,
							items: { type: 'object', properties: { data: str, alt: str, sensitive: flag } },
						},
						author: { type: 'object', optional: true, nullable: false, properties: person },
					},
				},
			},
		},
	},
	errors: {
		unavailable: {
			message: 'Agent request unavailable or not permitted.',
			code: 'AGENT_UNAVAILABLE',
			id: '1b2a4474-2768-4fe2-b70f-052e361d4175',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		action: { type: 'string', enum: ['status', 'list', 'checkBot', 'createBot', 'allow', 'deny', 'update', 'pause', 'resume', 'revoke',
			'inbox', 'openDirect', 'reply', 'read', 'delete', 'pending', 'accept', 'reject', 'suggest', 'ask', 'mute', 'unmute'] },
		id: { type: 'string', format: 'misskey:id', minLength: 1, maxLength: 32 },
		before: { type: 'string', format: 'misskey:id', minLength: 1, maxLength: 32 },
		key: { type: 'string', minLength: 43, maxLength: 43 },
		username: { type: 'string', minLength: 1, maxLength: 20 },
		target: { type: 'string', maxLength: 48 },
		text: { type: 'string', minLength: 1, maxLength: 2000 },
		settings: {
			type: 'object',
			additionalProperties: false,
			properties: {
				name: { type: 'string', minLength: 1, maxLength: 32 },
				icon: { type: 'string', maxLength: 8 },
				avatar: { type: 'string', minLength: 1, maxLength: 16384 },
				notify: { type: 'boolean' },
				review: { type: 'boolean' },
				thirdParty: { type: 'boolean' },
				scopes: { type: 'array', maxItems: 12, uniqueItems: true, items: {
					type: 'string', enum: ['agent:timeline:read', 'agent:images', 'agent:bot-post', 'agent:bot-public', 'agent:react', 'agent:owner-note', 'agent:publish', 'agent:public', 'agent:profile', 'agent:mentions:read', 'agent:mentions:handle', 'agent:mentions:reply'],
				} },
			},
			required: ['name', 'icon', 'notify', 'review', 'thirdParty', 'scopes'],
		},
	},
	required: ['action'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(agents: AgentService) {
		super(meta, paramDef, async (ps, me) => {
			try {
				return await agents.manage(me, ps);
			} catch (err) {
				if (err instanceof AgentError) throw new ApiError(meta.errors.unavailable);
				throw err;
			}
		});
	}
}
