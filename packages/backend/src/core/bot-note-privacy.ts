/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import type { EntityManager } from 'typeorm';
import { MiAgent } from '@/models/Agent.js';
import { MiNote } from '@/models/Note.js';
import { MiUser } from '@/models/User.js';
import { MiUserProfile } from '@/models/UserProfile.js';

type AgentReader = Pick<MiAgent, 'id' | 'ownerId' | 'botUserId'>;
type Reader = string | AgentReader;
type Policy = NonNullable<MiUserProfile['botNotePolicy']>;
type Candidate = Pick<MiNote, 'id' | 'userId' | 'userHost' | 'text' | 'mentions' | 'agentTarget'> & { policy: Policy | null };

// Misskey's mentions also include implicit reply recipients, specified recipients,
// CW and poll mentions. Only a resolved, explicit mention in the body qualifies.
function explicitlyCalls(note: Candidate, bot: Pick<MiUser, 'id' | 'username' | 'host'>, localHost: string) {
	if (!note.text || !note.mentions.includes(bot.id)) return false;
	const host = bot.host ?? localHost;
	const matches = (nodes: mfm.MfmNode[]): boolean => nodes.some(node => {
		if (node.type === 'quote') return false;
		if (node.type === 'mention') {
			return node.props.username.toLowerCase() === bot.username.toLowerCase() &&
				(node.props.host ?? note.userHost ?? localHost).toLowerCase() === host.toLowerCase();
		}
		return 'children' in node && matches(node.children ?? []);
	});
	return matches(mfm.parse(note.text));
}

// This is an additional restriction only. Normal visibility, blocks, grant
// scopes and the recipient's mention policy must still pass independently.
export async function deniedBotNotes(manager: EntityManager, host: string, reader: Reader, ids: string[]) {
	const denied = new Set<string>();
	if (!ids.length) return denied;
	const agent = typeof reader === 'string' ? null : reader;
	const botId = typeof reader === 'string' ? reader : reader.botUserId;
	const bot = botId ? await manager.findOne(MiUser, {
		where: { id: botId, isBot: true }, select: { id: true, username: true, host: true },
	}) : null;
	if (!agent && !bot) return denied;
	const link = agent ?? await manager.findOne(MiAgent, {
		where: { botUserId: bot!.id }, select: { id: true, ownerId: true },
	});

	// Recheck current rows, including on webhook retries. A removed note is
	// never an implicit grant to transmit a previously captured copy.
	for (const id of ids) denied.add(id);
	const rows = await manager.createQueryBuilder(MiNote, 'n')
		.leftJoin(MiUserProfile, 'p', 'p.userId = n.userId')
		.select('n.id', 'id').addSelect('n.userId', 'userId').addSelect('n.userHost', 'userHost')
		.addSelect('n.mentions', 'mentions').addSelect('n.text', 'text').addSelect('n.agentTarget', 'agentTarget')
		.addSelect('p.botNotePolicy', 'policy')
		.where('n.id = ANY(:ids)', { ids })
		.getRawMany<Candidate>();
	for (const row of rows) {
		if (row.policy == null || row.policy.mode === 'all' || row.userId === link?.ownerId || row.userId === bot?.id ||
			(bot && row.policy.allowed.includes(bot.id)) ||
			(row.policy.mode === 'mentions' && ((link && row.agentTarget?.id === link.id) || (bot && explicitlyCalls(row, bot, host))))) {
			denied.delete(row.id);
		}
	}

	return denied;
}

// REST, live events, notifications and queued webhooks can all carry packed
// notes, including nested replies, quotes and pins. Never mutate shared payloads.
function noteId(value: Record<string, unknown>) {
	return typeof value.id === 'string' && typeof value.visibility === 'string' &&
		(typeof value.userId === 'string' || 'author' in value) && ('text' in value || 'fileIds' in value) ? value.id : null;
}

export async function filterBotPayload(manager: EntityManager, host: string, userId: string, payload: unknown) {
	const ids = new Set<string>();

	function collect(value: unknown): void {
		if (value == null || typeof value !== 'object') return;
		const id = noteId(value as Record<string, unknown>);
		if (id) ids.add(id);
		for (const child of Object.values(value)) collect(child);
	}

	collect(payload);
	if (!ids.size) return payload;
	const denied = await deniedBotNotes(manager, host, userId, [...ids]);
	if (!denied.size) return payload;

	// Omit the entire affected item, including any precomputed summary. Keep
	// unrelated entries in lists and never touch other recipients' copies.
	function prune(value: unknown): unknown {
		if (value == null || typeof value !== 'object' || value instanceof Date) return value;
		if (Array.isArray(value)) return value.map(prune).filter(v => v !== undefined);
		const id = noteId(value as Record<string, unknown>);
		if (id && denied.has(id)) return undefined;
		const entries = Object.entries(value).map(([key, item]) => {
			const child = prune(item);
			// A permitted reply or quote is independent from the referenced note.
			if (id && item && child === undefined && (key === 'reply' || (key === 'renote' && 'text' in value && value.text))) {
				return [key, null] as const;
			}
			return [key, child] as const;
		});
		if (entries.some(([key, item]) => item === undefined && (value as Record<string, unknown>)[key] !== undefined)) return undefined;
		return Object.fromEntries(entries);
	}

	return prune(payload);
}
