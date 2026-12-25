/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { deniedBotNotes } from './bot-note-privacy.js';
import { In, type EntityManager } from 'typeorm';
import { MiAgent, MiAgentMention } from '@/models/Agent.js';
import { MiBlocking } from '@/models/Blocking.js';
import { MiFollowing } from '@/models/Following.js';
import { MiUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import { agentClients, agentWebhook, questionsEnabled, randomKey } from './agent-protocol.js';

export async function blocked(manager: EntityManager, agent: MiAgent, sender: string) {
	const ids = agent.botUserId ? [agent.ownerId, agent.botUserId] : [agent.ownerId];
	return manager.existsBy(MiBlocking, [
		{ blockerId: sender, blockeeId: In(ids) }, { blockerId: In(ids), blockeeId: sender },
	]);
}

export async function accepts(manager: EntityManager, agent: MiAgent, sender: MiUser) {
	if (!questionsEnabled() || agent.state !== 'active' || agent.expiresAt <= new Date() || !agent.settings.scopes.includes('agent:mentions:read')) return false;
	const client = agentClients().find(c => c.id === agent.clientId && c.redirect === agent.redirect);
	if (!client || sender.host || sender.isSuspended || sender.isDeleted || sender.isBot || sender.movedToUri) return false;
	if (agent.botUserId && !await manager.existsBy(MiUser, { id: agent.botUserId, isBot: true, isSuspended: false, isDeleted: false })) return false;
	const ownerId = agent.ownerId;
	if (await blocked(manager, agent, sender.id)) return false;
	if (ownerId === sender.id) return true;
	if (!agent.settings.thirdParty || !client.isolated || agent.policy === 'owner' || !await manager.existsBy(MiUser, { id: ownerId, isSuspended: false, isDeleted: false })) return false;
	if (agent.policy === 'public') return true;
	return await manager.countBy(MiFollowing, [
		{ followerId: sender.id, followeeId: ownerId }, { followerId: ownerId, followeeId: sender.id },
	]) === 2;
}

// Queue references only. Recheck visibility, sender and consent before every read or reply.
export async function queueBotMentions(manager: EntityManager, note: MiNote, host: string) {
	if (!questionsEnabled() || note.userHost || note.channelId || note.includeDefault === false || !note.mentions.length ||
		!['public', 'home'].includes(note.visibility) || note.agent || note.agentTarget) return;
	const agents = await manager.findBy(MiAgent, { botUserId: In(note.mentions), state: 'active' });
	if (!agents.length) return;
	const sender = await manager.findOneBy(MiUser, { id: note.userId });
	if (!sender) return;
	for (const target of agents) {
		await manager.transaction(async tx => {
			const agent = await tx.findOne(MiAgent, { where: { id: target.id, connection: target.connection }, lock: { mode: 'pessimistic_write' } });
			if (!agent || !await accepts(tx, agent, sender)) return;
			if ((await deniedBotNotes(tx, host, agent, [note.id])).size) return;
			const eventId = agentWebhook(agent) ? randomKey() : null;
			await tx.createQueryBuilder().insert().into(MiAgentMention).values({
				agentId: agent.id, noteId: note.id, state: 'waiting', eventId, wakeAt: eventId ? new Date() : null,
			}).orIgnore().execute();
		});
	}
}
