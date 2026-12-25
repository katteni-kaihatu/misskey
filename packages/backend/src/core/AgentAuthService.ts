/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { verifyChallenge } from 'pkce-challenge';
import type { MiMeta } from '@/models/Meta.js';
import { UtilityService } from './UtilityService.js';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import { MiAgent, MiAgentGrant, MiAgentMention, MiAgentOperation, type AgentSettings } from '@/models/Agent.js';
import { MiUser } from '@/models/User.js';
import { agentAvatar } from './agent-avatar.js';
import { IdService } from './IdService.js';
import { agentClients, agentEnabled, agentScopes, checkAgent, digest, randomKey, validateAgentRequest } from './agent-protocol.js';

export function visibleAgentSettings(settings: MiAgent['settings']): AgentSettings {
	const visible = { ...settings };
	delete visible.pendingWelcome;
	return visible;
}

function revision(agent: MiAgent) {
	return digest(JSON.stringify([agent.connection, agent.botUserId, agent.state, visibleAgentSettings(agent.settings)]));
}

const deadline = () => new Date(Date.now() + 300000);
const ttl = 24 * 3600;
export const agentIcons = ['🤖', '🪐', '🦉', '🧭', '🌙', '🐈'];

export function validateName(name: string) {
	checkAgent(!/[\[\]$<>]/.test(name) && name.trim().length > 0 && name.length <= 32 && !/[\p{Cc}\p{Cf}@]/u.test(name));
}

export function validateSettings(s: AgentSettings, scopes: string[], isolated: boolean) {
	validateName(s.name);
	checkAgent(agentIcons.includes(s.icon));
	checkAgent(s.scopes.length && s.scopes.every(x => scopes.includes(x) && agentScopes().includes(x)), 403);
	checkAgent(!s.scopes.includes('agent:public') || s.scopes.includes('agent:publish'), 403);
	checkAgent(!s.scopes.includes('agent:bot-public') || s.scopes.includes('agent:bot-post'), 403);
	checkAgent(!s.scopes.includes('agent:images') || s.scopes.includes('agent:bot-post') || s.scopes.includes('agent:publish'), 403);
	const read = s.scopes.includes('agent:mentions:read');
	checkAgent(read === s.scopes.includes('agent:mentions:handle'));
	checkAgent(read || !s.scopes.includes('agent:mentions:reply'));
	checkAgent(!s.thirdParty || (read && isolated), 403);
}

export async function invalidateAgent(manager: EntityManager, agent: MiAgent) {
	await manager.update(MiAgentOperation, { agentId: agent.id, status: 'pending' }, { status: 'rejected', payload: null });
	await manager.update(MiAgentOperation, { agentId: agent.id, notify: true }, { notify: false });
	await manager.delete(MiAgentMention, { agentId: agent.id });
}

@Injectable()
export class AgentAuthService {
	constructor(
		@Inject(DI.db) private db: DataSource,
		private ids: IdService,
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		private utilityService: UtilityService,
	) {}

	public checkBotName(name: string) {
		checkAgent(!this.utilityService.isKeyWordIncluded(name, this.meta.prohibitedWordsForNameOfUser), 400, 'invalid_name');
	}

	public async syncBot(manager: EntityManager, agent: MiAgent) {
		if (!agent.botUserId) return;
		const { name, avatar } = agent.settings;
		this.checkBotName(name);
		const avatarUrl = avatar ? this.config.url + '/agent/avatars/' + agent.botUserId + '/' + digest(avatar) : null;
		const changed = await manager.update(MiUser, { id: agent.botUserId, isBot: true, isSuspended: false, isDeleted: false }, { name, avatarUrl });
		checkAgent(changed.affected, 403);
	}

	public async start(params: Record<string, string>, resource: string) {
		checkAgent(agentEnabled(), 404);
		const request = validateAgentRequest(params, resource);
		if (request.name) validateName(request.name);
		if (request.avatar) request.avatar = await agentAvatar(request.avatar);
		const key = randomKey();
		await this.db.manager.createQueryBuilder().delete().from(MiAgentGrant)
			.where('id IN (SELECT id FROM agent_grant WHERE "expiresAt" < NOW() LIMIT 50)').execute();
		await this.db.manager.insert(MiAgentGrant, { id: digest(key), request, expiresAt: deadline() });
		return key;
	}

	public async review(key: string) {
		const grant = await this.db.manager.findOneBy(MiAgentGrant, { id: digest(key) });
		checkAgent(grant && !grant.approval && grant.expiresAt > new Date(), 410);
		const { client, scopes, name, avatar } = grant.request;
		return { client, scopes, name, avatar };
	}

	public async decide(ownerId: string, key: string, settings?: AgentSettings, agentId?: string) {
		return this.db.transaction(async manager => {
			const grant = await manager.findOne(MiAgentGrant, { where: { id: digest(key) }, lock: { mode: 'pessimistic_write' } });
			checkAgent(grant && !grant.approval && grant.expiresAt > new Date(), 410);
			const { client, scopes, state } = grant.request;
			const target = new URL(client.redirect);
			target.searchParams.set('state', state);
			if (settings) {
				validateSettings(settings, scopes, client.isolated);
				const agent = agentId ? await manager.findOneBy(MiAgent, { id: agentId, ownerId, clientId: client.id, redirect: client.redirect }) : null;
				checkAgent(!agentId || agent, 403);
				if (settings.avatar && settings.avatar !== agent?.settings.avatar && settings.avatar !== grant.request.avatar) {
					settings.avatar = await agentAvatar(settings.avatar);
				}
				const code = randomKey();
				grant.approval = { ownerId, settings, agentId, connection: agent ? revision(agent) : undefined };
				grant.codeDigest = digest(code);
				grant.expiresAt = deadline();
				await manager.save(grant);
				target.searchParams.set('code', code);
			} else {
				await manager.delete(MiAgentGrant, grant.id);
				target.searchParams.set('error', 'access_denied');
			}
			return target.toString();
		});
	}

	public async exchange(p: Record<string, string>, resource: string) {
		checkAgent(agentEnabled() && p.grant_type === 'authorization_code' && p.code && /^[\w.~-]{43,128}$/.test(p.code_verifier));
		const result = await this.db.transaction(async manager => {
			const grant = await manager.findOne(MiAgentGrant, { where: { codeDigest: digest(p.code) }, lock: { mode: 'pessimistic_write' } });
			checkAgent(grant?.approval && grant.expiresAt > new Date(), 400, 'invalid_grant');
			const { client, challenge, scopes } = grant.request;
			const { ownerId, settings, agentId, connection } = grant.approval;
			const current = agentClients().find(c => c.id === p.client_id && c.redirect === p.redirect_uri);
			checkAgent(current && current.id === client.id && current.redirect === client.redirect && grant.request.resource === resource && (!p.resource || p.resource === resource), 400, 'invalid_grant');
			checkAgent(await verifyChallenge(p.code_verifier, challenge), 400, 'invalid_grant');
			if (grant.usedConnection) {
				const compromised = await manager.findOne(MiAgent, { where: { connection: grant.usedConnection }, lock: { mode: 'pessimistic_write' } });
				if (compromised) {
					await invalidateAgent(manager, compromised);
					await manager.update(MiAgent, compromised.id, { state: 'revoked', tokenDigest: null });
				}
				return null;
			}
			validateSettings(settings, scopes, current.isolated);
			checkAgent(await manager.existsBy(MiUser, { id: ownerId, isSuspended: false, isDeleted: false }), 403);
			const agent = agentId ? await manager.findOne(MiAgent, { where: { id: agentId, ownerId }, lock: { mode: 'pessimistic_write' } }) : new MiAgent();
			checkAgent(agent && (!agentId || (revision(agent) === connection && agent.redirect === client.redirect)), 403);
			if (agentId) await invalidateAgent(manager, agent);
			const token = 'agent_' + randomKey();
			agent.id = agentId ?? this.ids.gen();
			agent.ownerId = ownerId;
			agent.connection = randomKey();
			agent.clientId = client.id;
			agent.redirect = client.redirect;
			agent.settings = {
				...settings,
				pendingWelcome: {
					reconnected: !!agentId,
					added: agentId ? settings.scopes.filter(scope => !agent.settings.scopes.includes(scope)) : [],
				},
			};
			agent.state = 'active';
			agent.policy = 'owner';
			agent.tokenDigest = digest(token);
			agent.expiresAt = new Date(Date.now() + ttl * 1000);
			agent.lastUsedAt = null;
			await this.syncBot(manager, agent);
			await manager.save(agent);
			await manager.update(MiAgentGrant, grant.id, { usedConnection: agent.connection });
			return { access_token: token, token_type: 'Bearer', expires_in: ttl, scope: settings.scopes.join(' ') };
		});
		checkAgent(result, 400, 'invalid_grant');
		return result;
	}
}
