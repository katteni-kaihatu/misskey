/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { writeFile } from 'node:fs/promises';
import type { MiDriveFile } from '@/models/DriveFile.js';
import { createTemp } from '@/misc/create-temp.js';
import { DriveService } from './DriveService.js';
import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { DataSource, In, IsNull, LessThan, MoreThan, type EntityManager } from 'typeorm';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import { MiAgent, MiAgentMention, MiAgentMute, MiAgentOperation, type AgentImage, type AgentProfile, type AgentSettings } from '@/models/Agent.js';
import { MiUserProfile } from '@/models/UserProfile.js';
import { MiUser } from '@/models/User.js';
import { MiNote } from '@/models/Note.js';
import { accepts, blocked } from './agent-mentions.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';
import { SignupService } from './SignupService.js';
import { ReactionService } from './ReactionService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { QueryService } from './QueryService.js';
import { deniedBotNotes } from './bot-note-privacy.js';
import { readHomeTimeline } from './agent-home-timeline.js';
import { RoleService } from './RoleService.js';
import { IdService } from './IdService.js';
import { NoteCreateService, type AgentPost } from './NoteCreateService.js';
import { NotificationService } from './NotificationService.js';
import { HttpRequestService } from './HttpRequestService.js';
import { AgentAuthService, agentIcons, invalidateAgent, validateName, validateSettings, visibleAgentSettings } from './AgentAuthService.js';
import { describeConnection } from './agent-onboarding.js';
import { agentAvatar, agentImages, type AgentImageInput } from './agent-avatar.js';
import { agentClients, agentEnabled, agentScopes, agentWebhook, agentWakeRequest, checkAgent, digest, questionsEnabled, randomKey, type AgentScope } from './agent-protocol.js';

const profile = (a: MiAgent): AgentProfile => ({ id: a.id, ...(a.bot ? { botUsername: a.bot.username, ownerId: a.ownerId } : {}), name: a.settings.name, icon: a.settings.icon, ...(a.settings.avatar ? { avatar: a.settings.avatar } : {}) });
const registered = (a: MiAgent) => agentClients().find(c => c.id === a.clientId && c.redirect === a.redirect);
const active = (a: MiAgent) => a.state === 'active' && a.expiresAt > new Date() && !!registered(a);
const permits = (a: MiAgent, scope: AgentScope) => active(a) && a.settings.scopes.includes(scope) && agentScopes().includes(scope);
const approvalLimit = 60 * 60 * 1000;

export type AgentAction = {
	action: string;
	key?: string;
	id?: string;
	target?: string;
	username?: string;
	text?: string;
	settings?: AgentSettings;
	before?: string;
};

@Injectable()
export class AgentService implements OnModuleInit, OnApplicationShutdown {
	private timer?: ReturnType<typeof setInterval>;

	constructor(
		@Inject(DI.db) private db: DataSource,
		private limiter: RateLimiterService,
		private queryService: QueryService,
		private roles: RoleService,
		private ids: IdService,
		private auth: AgentAuthService,
		private notifications: NotificationService,
		private http: HttpRequestService,
		private notes: NoteCreateService,
		private drive: DriveService,
		private signup: SignupService,
		private reactions: ReactionService,
		@Inject(DI.config) private config: Config,
	) {}

	public onModuleInit() {
		if (agentEnabled()) {
			this.timer = setInterval(() => void this.flush().catch(() => {
				console.warn('Agent notification delivery deferred');
			}), 30000);
			this.timer.unref();
		}
	}

	public onApplicationShutdown() {
		clearInterval(this.timer);
	}

	private async flush() {
		if (!agentEnabled()) return;
		await this.db.manager.update(MiAgentOperation, { status: 'pending', createdAt: LessThan(new Date(Date.now() - approvalLimit)) }, { status: 'rejected', payload: null });
		const waiting = await this.db.manager.find(MiAgentOperation, { where: { notify: true }, select: { id: true, agentId: true }, take: 50, order: { id: 'ASC' } });
		for (const item of waiting) {
			await this.notify(item).catch(() => { /* retry independently */ });
		}
		if (questionsEnabled() && process.env.MISSKEY_AGENT_WEBHOOK_URL) {
			const due = await this.db.manager.find(MiAgentMention, {
				where: { wakeAt: LessThan(new Date()), state: 'waiting' }, order: { wakeAt: 'ASC' }, take: 8,
			});
			await Promise.allSettled(due.map(m => this.wake(m)));
		}
	}

	// Deliver only a wake-up hint to the administrator-registered client. The OAuth
	// connection must fetch the question separately, after checking current access.
	private async wake(m: MiAgentMention) {
		await this.db.transaction(async manager => {
			const agent = await this.lock(manager, m.agentId);
			const row = await manager.findOneBy(MiAgentMention, { noteId: m.noteId, agentId: m.agentId, state: 'waiting', wakeAt: LessThan(new Date()) });
			if (!row || !row.eventId) return;
			const hook = agentWebhook(agent);
			row.wakeAt = null;
			if (hook && await this.question(manager, agent, row.noteId)) {
				try {
					const res = await this.http.send(hook.endpoint, agentWakeRequest(row.eventId, hook.secret));
					await res.text();
				} catch {
					row.attempts++;
					if (row.attempts < 5) row.wakeAt = new Date(Date.now() + 30000 * 2 ** row.attempts);
				}
			}
			await manager.save(row);
		});
	}

	private async notify(item: Pick<MiAgentOperation, 'id' | 'agentId'>) {
		await this.db.transaction(async manager => {
			const agent = await this.lock(manager, item.agentId);
			const op = await manager.findOneBy(MiAgentOperation, { id: item.id, notify: true });
			if (!op) return;
			if (agent.settings.notify && op.status === 'saved' && !op.read && permits(agent, 'agent:owner-note') && await this.enabledUser(manager, agent.ownerId)) {
				if (!op.noteId || await this.directNote(manager, agent, op.noteId, false)) {
					await this.notifications.sendAgentNotification(agent.ownerId, op.id, op.noteId);
				}
			}
			await manager.update(MiAgentOperation, op.id, { notify: false });
		});
	}

	private enabledUser(manager: EntityManager, id: string) {
		return manager.findOneBy(MiUser, { id, isSuspended: false, isDeleted: false });
	}

	private async lock(manager: EntityManager, id: string) {
		const agent = await manager.findOne(MiAgent, { where: { id }, lock: { mode: 'pessimistic_write' } });
		checkAgent(agent, 404);
		if (agent.botUserId) agent.bot = await manager.findOneBy(MiUser, { id: agent.botUserId, isBot: true, host: IsNull() });
		return agent;
	}

	public async avatar(id: string, hash: string) {
		const agent = await this.db.manager.findOneBy(MiAgent, { botUserId: id });
		const avatar = agent?.settings.avatar;
		checkAgent(avatar && digest(avatar) === hash && await this.enabledUser(this.db.manager, id), 404);
		return Buffer.from(avatar.split(',')[1], 'base64');
	}

	private async available(username: string) {
		try {
			await this.signup.checkUsername(username);
			return true;
		} catch (e) {
			if (e instanceof Error && ['INVALID_USERNAME', 'DUPLICATED_USERNAME', 'USED_USERNAME'].includes(e.message)) return false;
			throw e;
		}
	}

	private async propose(agent: MiAgent, input: Record<string, string>) {
		checkAgent(!agent.botUserId && input.username, 409, 'bot_already_linked');
		checkAgent(!await this.limiter.limit({ key: 'agent/propose', duration: 60000, max: 12 }, agent.ownerId), 429);
		const ids = [...new Set([input.username, input.alternative, input.another].filter(Boolean).map(n => n.replace(/^@/, '')))];
		checkAgent(ids.every(n => /^[a-zA-Z0-9_]{1,20}$/.test(n)), 400, 'invalid_username');
		const suggestions = await Promise.all(ids.map(async username => ({ username, available: await this.available(username) })));
		const params = new URLSearchParams({ bot: agent.id, ids: ids.join(',') });
		return { suggestions, setupUrl: this.config.url + '/settings/agents?' + params.toString(), requiresOwnerConfirmation: true };
	}

	public async manage(me: MiUser, p: AgentAction) {
		const ownerId = me.id;
		const db = this.db.manager;
		if (p.action === 'status') return { enabled: agentEnabled(), questions: questionsEnabled() };
		checkAgent(agentEnabled(), 404);
		if (p.action === 'allow' || p.action === 'deny') {
			checkAgent(p.key && (p.action === 'deny' || p.settings));
			return { redirect: await this.auth.decide(ownerId, p.key, p.action === 'allow' ? p.settings : undefined, p.id) };
		}
		if (p.action === 'list') {
			const agents = await db.find(MiAgent, { where: { ownerId }, relations: { bot: true } });
			const review = p.key ? await this.auth.review(p.key) : undefined;
			const mutes = await db.findBy(MiAgentMute, { viewerId: ownerId });
			const mutedAgents = await db.findBy(MiAgent, { id: In(mutes.filter(m => m.target.startsWith('agent:')).map(m => m.target.slice(6))) });
			const mutedOwners = await db.find(MiUser, {
				select: { username: true, id: true },
				where: { id: In(mutes.filter(m => m.target.startsWith('owner:')).map(m => m.target.slice(6))) },
			});
			const muteLabels = [
				...mutedAgents.filter(a => a.settings.scopes.some(scope => scope === 'agent:publish' || scope === 'agent:bot-post' || scope === 'agent:mentions:reply'))
					.map(a => ({ target: 'agent:' + a.id, name: a.settings.icon + ' ' + a.settings.name })),
				...mutedOwners.map(u => ({ target: 'owner:' + u.id, name: '@' + u.username })),
			];
			return {
				legacyInbox: !review && await db.existsBy(MiAgentOperation, { agentId: In(agents.map(a => a.id)), status: 'saved', noteId: IsNull() }),
				review, icons: agentIcons, muteLabels, scopes: agentScopes(), mutes: mutes.map(m => m.target),
				agents: agents.filter(a => !review || (a.clientId === review.client.id && a.redirect === review.client.redirect)).map(a => ({
					...profile(a), settings: visibleAgentSettings(a.settings), state: a.state === 'active' && !active(a) ? 'expired' : a.state,
					lastUsedAt: a.lastUsedAt?.toISOString(), expiresAt: a.expiresAt.toISOString(), client: registered(a)?.name ?? a.clientId,
					policy: a.policy,
				})),
			};
		}
		if (p.action === 'inbox' || p.action === 'pending') {
			const agents = await db.find(MiAgent, { where: { ownerId }, select: { id: true } });
			const items = await db.find(MiAgentOperation, { where: {
				agentId: In(agents.map(a => a.id)), status: p.action === 'inbox' ? 'saved' : 'pending',
				...(p.action === 'inbox' && !p.id ? { noteId: IsNull() } : {}),
				...(p.id ? { id: p.id } : p.before ? { id: LessThan(p.before) } : {}),
			}, order: { id: 'DESC' }, take: p.action === 'pending' ? 4 : 30 });
			const questions = await db.find(MiNote, { where: { id: In(items.flatMap(o => o.payload?.mentionId ? [o.payload.mentionId] : [])) }, relations: { user: true } });
			return { items: items.map(o => ({
				id: o.id, ...(o.noteId ? { noteId: o.noteId } : {}), ...o.payload, read: o.read, createdAt: o.createdAt.toISOString(),
				recipient: questions.find(n => n.id === o.payload?.mentionId)?.user?.username,
			})) };
		}
		if (p.action === 'mute' || p.action === 'unmute') {
			checkAgent(p.target && /^(all|(?:owner|agent):[\w-]{1,32})$/.test(p.target));
			const key = { viewerId: ownerId, target: p.target };
			if (p.action === 'mute') await db.createQueryBuilder().insert().into(MiAgentMute).values(key).orIgnore().execute();
			else await db.delete(MiAgentMute, key);
			return {};
		}
		if (p.action === 'suggest') return this.suggest(me, p);
		checkAgent(p.id);
		const id = p.id;
		let createdBot: MiUser | undefined;
		let post: AgentPost | undefined;
		const result = await this.withUploads(async (manager, files) => {
			if (p.action === 'reply') {
				const note = await manager.findOneBy(MiNote, { id, visibility: 'specified' });
				checkAgent(note?.agent && p.text?.trim(), 404);
				const agent = await this.lock(manager, note.agent.id);
				checkAgent(agent.ownerId === ownerId && (!agent.botUserId || (agent.bot && !agent.bot.isSuspended && !agent.bot.isDeleted)) && permits(agent, 'agent:owner-note') && await this.directNote(manager, agent, id, false), 403);
				post = { manager, target: { ...profile(agent), ownerUsername: me.username } };
				const reply = await this.create(post, me, p.text!, 'specified', id, note.userId);
				await manager.insert(MiAgentMention, { agentId: agent.id, noteId: reply.id, state: 'private' });
				return { noteId: reply.id };
			}
			if (p.action === 'ask') {
				const agent = await this.lock(manager, id);
				// Serialize the sender budget across different recipients.
				await manager.findOneOrFail(MiUser, { where: { id: me.id }, lock: { mode: 'pessimistic_write' } });
				const since = this.ids.gen(Date.now() - approvalLimit);
				const sent = await manager.createQueryBuilder(MiNote, 'n').where('n.userId = :ownerId AND n.id > :since AND n.agentTarget IS NOT NULL', { ownerId, since }).getCount();
				checkAgent(sent < 30, 429);
				checkAgent(p.text && p.text.trim() && await accepts(manager, agent, me), 403);
				const owner = agent.ownerId === me.id ? me : await this.enabledUser(manager, agent.ownerId);
				checkAgent(owner, 403);
				checkAgent(await this.canAsk(manager, agent, ownerId), 403);
				post = { manager, target: { ...profile(agent), ownerUsername: owner.username } };
				const note = await this.create(post, me, p.text, 'home', null);
				checkAgent(note.visibility === 'home');
				const eventId = agentWebhook(agent) ? randomKey() : null;
				await manager.insert(MiAgentMention, { agentId: id, noteId: note.id, state: 'waiting', eventId, wakeAt: eventId ? new Date() : null });
				return { noteId: note.id };
			}
			if (['read', 'delete', 'openDirect', 'accept', 'reject'].includes(p.action)) {
				const item = await manager.findOneBy(MiAgentOperation, { id });
				checkAgent(item, 404);
				const agent = await this.lock(manager, item.agentId);
				checkAgent(agent.ownerId === ownerId, 404);
				const op = await manager.findOneByOrFail(MiAgentOperation, { id });
				if (p.action === 'openDirect') {
					checkAgent(op.status === 'saved' && op.scope === 'agent:owner-note', 404);
					if (op.noteId) return { noteId: op.noteId };
					checkAgent(op.payload && op.payload.author.id === agent.id, 404);
					post = { manager, agent: op.payload.author };
					const note = await this.create(post, me, op.payload.text, 'specified', null);
					await manager.update(MiAgentOperation, id, { noteId: note.id, payload: null, read: true, notify: false });
					return { noteId: note.id };
				}
				if (p.action === 'read' || p.action === 'delete') {
					checkAgent(op.status === 'saved' && !op.noteId, 404);
					await manager.update(MiAgentOperation, id, p.action === 'read' ? { read: true, notify: false } : { payload: null, status: 'deleted', notify: false });
					return {};
				}
				checkAgent(op.status === 'pending' && agent.connection === op.connection, 409);
				if (p.action === 'reject') {
					await manager.update(MiAgentOperation, id, { payload: null, status: 'rejected' });
					return {};
				}
				post = await this.publish(manager, agent, op, me, files);
				return { noteId: op.noteId! };
			}
			const agent = await this.lock(manager, id);
			checkAgent(agent.ownerId === ownerId, 404);
			if (p.action === 'checkBot' || p.action === 'createBot') {
				checkAgent(p.username && !me.isBot && !me.movedToUri && !agent.botUserId && active(agent), 403);
				if (p.action === 'checkBot') return { available: await this.available(p.username) };
				checkAgent(!await this.limiter.limit({ key: 'agent/createBot', duration: approvalLimit, max: 3 }, ownerId), 429);
				await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['signup:username:' + p.username.toLowerCase()]);
				checkAgent(await this.available(p.username), 409);
				const { account } = await this.signup.signup({ username: p.username, agentBot: { manager, name: agent.settings.name } });
				agent.botUserId = account.id;
				createdBot = account;
				await this.auth.syncBot(manager, agent);
				await manager.update(MiAgentOperation, { agentId: id, status: 'pending' }, { status: 'rejected', payload: null });
			} else if (p.action === 'update') {
				const s = p.settings;
				checkAgent(s && (!s.thirdParty || agent.settings.thirdParty) && (s.review || !agent.settings.review), 403);
				validateSettings(s, agent.settings.scopes, !!registered(agent)?.isolated);
				if (s.avatar && s.avatar !== agent.settings.avatar) s.avatar = await agentAvatar(s.avatar);
				if (s.scopes.length !== agent.settings.scopes.length || s.review !== agent.settings.review || s.thirdParty !== agent.settings.thirdParty) {
					await invalidateAgent(manager, agent);
					agent.policy = 'owner';
				}
				agent.settings = { ...s, pendingWelcome: agent.settings.pendingWelcome };
				await this.auth.syncBot(manager, agent);
			} else if (p.action === 'resume') {
				checkAgent(agent.state === 'paused');
				agent.state = 'active';
			} else {
				checkAgent(p.action === 'revoke' || (p.action === 'pause' && agent.state === 'active'));
				await invalidateAgent(manager, agent);
				agent.state = p.action === 'revoke' ? 'revoked' : 'paused';
				if (agent.state === 'revoked') {
					agent.tokenDigest = null;
					agent.connection = this.ids.gen();
				}
			}
			await manager.save(agent);
			return {};
		});
		if (createdBot) this.signup.announceSignup(createdBot);
		post?.afterCommit?.();
		return result;
	}

	public async authenticate(token: string) {
		checkAgent(agentEnabled() && /^agent_[\w-]{43}$/.test(token), 401, 'invalid_token');
		const agent = await this.db.manager.findOneBy(MiAgent, { tokenDigest: digest(token) });
		checkAgent(agent && active(agent) && await this.enabledUser(this.db.manager, agent.ownerId), 401, 'invalid_token');
		return agent;
	}

	public async invoke(initial: MiAgent, name: string, input: Record<string, string>, sources?: AgentImageInput[]) {
		let post: AgentPost | undefined;
		let notify: MiAgentOperation | undefined;
		let avatar: string | undefined;
		let images: AgentImage[] | undefined;
		if (sources) {
			checkAgent(name === 'createNote' && initial.botUserId && permits(initial, 'agent:images'), 403, 'images_not_permitted');
			checkAgent(input.actor === 'bot' || input.actor === 'owner', 400, 'choose_actor');
			checkAgent(permits(initial, input.actor === 'bot' ? 'agent:bot-post' : 'agent:publish'), 403);
			checkAgent(['home', 'followers', 'public'].includes(input.visibility));
			checkAgent(input.visibility !== 'public' || permits(initial, input.actor === 'bot' ? 'agent:bot-public' : 'agent:public'), 403);
			checkAgent(typeof input.requestId === 'string' && /^[\w.-]{1,96}$/.test(input.requestId));
			if (!await this.db.manager.existsBy(MiAgentOperation, { connection: initial.connection, requestId: input.requestId })) {
				checkAgent(!await this.limiter.limit({ key: 'agent/images', duration: 60000, max: 5 }, initial.ownerId), 429, 'rate_limited');
				images = await agentImages(sources, this.http);
			}
		}
		// Never hold a database lock during a remote fetch. Recheck the grant and
		// the operation receipt under the lock below, including on concurrent retries.
		if (input.avatar) {
			const scope = operationScope(name, input.actor);
			checkAgent(scope && permits(initial, scope) && permits(initial, 'agent:profile'), 403);
			checkAgent(!input.icon && typeof input.requestId === 'string' && /^[\w.-]{1,96}$/.test(input.requestId));
			if (!await this.db.manager.existsBy(MiAgentOperation, { connection: initial.connection, requestId: input.requestId })) {
				checkAgent(!await this.limiter.limit({ key: 'agent/avatar', duration: 60000, max: 8 }, initial.ownerId), 429, 'rate_limited');
				avatar = await agentAvatar(input.avatar, this.http);
			}
		}
		const result = await this.withUploads(async (manager, files) => {
			const agent = await this.lock(manager, initial.id);
			const owner = await this.enabledUser(manager, agent.ownerId);
			checkAgent(owner && active(agent) && initial.connection === agent.connection && initial.tokenDigest === agent.tokenDigest, 401);
			checkAgent(!owner.movedToUri && (!agent.botUserId || (agent.bot && !agent.bot.isSuspended && !agent.bot.isDeleted && !agent.bot.movedToUri)), 403);
			await manager.update(MiAgent, agent.id, {
				lastUsedAt: new Date(),
				...(name === 'getConnection' && agent.settings.pendingWelcome ? { settings: visibleAgentSettings(agent.settings) } : {}),
			});
			if (name === 'proposeBotIds') return this.propose(agent, input);
			if (name === 'getConnection') {
				return describeConnection(agent, owner.username, agent.settings.scopes.filter(s => permits(agent, s)), !!registered(agent)?.isolated, this.config.url);
			}
			if (name === 'getOperation') {
				const op = await manager.findOneBy(MiAgentOperation, { id: input.id, connection: agent.connection });
				checkAgent(op && permits(agent, op.scope), 404);
				return this.receipt(op);
			}
			if (name === 'readHomeTimeline') {
				checkAgent(permits(agent, 'agent:timeline:read'), 403);
				checkAgent(!await this.limiter.limit({ key: 'agent/home', duration: 60000, max: 12 }, owner.id), 429, 'rate_limited');
				return readHomeTimeline(manager, this.queryService, this.ids, owner, agent, this.config.host);
			}
			if (name === 'listOwnerReplies') {
				checkAgent(permits(agent, 'agent:owner-note'), 403);
				const items = await manager.find(MiAgentMention, {
					where: { agentId: agent.id, state: 'private', ...(input.before ? { noteId: LessThan(input.before) } : {}) },
					take: 20, order: { noteId: 'DESC' },
				});
				const replies = [];
				for (const item of items) {
					const note = await this.directNote(manager, agent, item.noteId, true);
					if (note) replies.push({ id: note.id, replyId: note.replyId, text: note.text });
					else await manager.delete(MiAgentMention, { noteId: item.noteId, agentId: agent.id });
				}
				return { replies, before: items.at(-1)?.noteId };
			}
			if (name === 'listMentions') {
				checkAgent(permits(agent, 'agent:mentions:read'), 403);
				const items = await manager.find(MiAgentMention, {
					where: { agentId: agent.id, state: 'waiting', ...(input.before ? { noteId: LessThan(input.before) } : {}) },
					take: 20, order: { noteId: 'DESC' },
				});
				const questions = [];
				for (const item of items) {
					const note = await this.question(manager, agent, item.noteId);
					if (note) questions.push({ id: note.id, text: note.text, sender: note.user?.username, fromOwner: note.userId === owner.id });
					else await manager.delete(MiAgentMention, { noteId: item.noteId, agentId: agent.id });
				}
				return { questions, before: items.at(-1)?.noteId };
			}

			const scope = operationScope(name, input.actor);
			checkAgent(scope && permits(agent, scope), 403);
			checkAgent(typeof input.requestId === 'string' && /^[\w.-]{1,96}$/.test(input.requestId));
			const hash = digest(JSON.stringify([name, Object.entries(input).sort(), ...(sources ? [sources] : [])]));
			const previous = await manager.findOneBy(MiAgentOperation, { connection: agent.connection, requestId: input.requestId });
			if (previous) {
				checkAgent(previous.digest === hash, 409, 'request_id_conflict');
				return this.receipt(previous);
			}
			const createdAt = MoreThan(new Date(Date.now() - approvalLimit));
			const operations = manager.getRepository(MiAgentOperation);
			checkAgent(await operations.countBy({ agentId: agent.id, createdAt }) < 10, 429, 'rate_limited');
			checkAgent(await operations.count({ where: { agent: { ownerId: agent.ownerId }, createdAt } }) < 50, 429, 'rate_limited');
			const op = operations.create({
				id: this.ids.gen(), agentId: agent.id, connection: agent.connection, requestId: input.requestId,
				createdAt: new Date(), digest: hash, scope, status: 'done', notify: false, read: false, payload: null, noteId: null,
			});
			if (name === 'updateProfile') {
				checkAgent(input.name || input.avatar || input.icon);
				const { name: displayName, icon, avatar: photo } = this.persona(agent, input, avatar);
				agent.settings = { ...agent.settings, name: displayName, icon, avatar: photo };
				await this.auth.syncBot(manager, agent);
				await manager.update(MiAgent, agent.id, { settings: agent.settings });
			} else if (name === 'react') {
				const bot = agent.bot;
				checkAgent(bot && input.id && input.reaction && input.reaction.length <= 64, 403);
				const target = await manager.findOne(MiNote, { where: { id: input.id }, relations: { user: true } });
				checkAgent(target?.user && !target.user.host && !target.user.isSuspended && !target.user.isDeleted && !target.channelId &&
					(target.visibility === 'public' || target.visibility === 'home') && !await blocked(manager, agent, target.userId), 404);
				checkAgent(!(await deniedBotNotes(manager, this.config.host, agent, [target.id])).size, 404);
				try {
					await this.reactions.create(bot, target, input.reaction);
				} catch (err) {
					if (!(err instanceof IdentifiableError)) throw err;
					checkAgent(err.id === '51c42bb4-931a-456b-bff7-e5a8a70dd298', 403);
				}
			} else if (name === 'setMentionPolicy') {
				checkAgent(input.policy === 'owner' || ((input.policy === 'mutual' || input.policy === 'public') && agent.settings.thirdParty && registered(agent)?.isolated), 403);
				await manager.update(MiAgent, agent.id, { policy: input.policy });
			} else if (name === 'dismissMention') {
				const changed = await manager.update(MiAgentMention, { noteId: input.id, agentId: agent.id, state: 'waiting' }, { state: 'done' });
				checkAgent(changed.affected, 404);
			} else {
				if (sources) checkAgent(images && agent.bot && permits(agent, 'agent:images'), 403);
				checkAgent((images || input.text?.trim()) && (!input.text || input.text.length <= 2000));
				op.payload = { text: input.text ?? '', images, author: this.persona(agent, input, avatar) };
				if (scope === 'agent:owner-note') {
					if (input.replyId) {
						checkAgent(await this.directNote(manager, agent, input.replyId, true), 404);
						const changed = await manager.update(MiAgentMention, { noteId: input.replyId, agentId: agent.id, state: 'private' }, { state: 'done' });
						checkAgent(changed.affected, 404);
					}
					post = { manager, agent: op.payload.author };
					const note = await this.create(post, agent.bot ?? owner, input.text, 'specified', input.replyId ?? null);
					op.noteId = note.id;
					op.payload = null;
					op.status = 'saved';
					op.notify = agent.settings.notify;
					if (op.notify) notify = op;
				} else {
					if (scope === 'agent:publish' || scope === 'agent:bot-post') {
						checkAgent(input.actor === 'owner' || (input.actor === 'bot' && agent.bot) || (!agent.bot && !input.actor), 400, 'choose_actor');
						op.payload.actor = input.actor === 'bot' ? 'bot' : 'owner';
						checkAgent(input.visibility === 'home' || input.visibility === 'followers' || input.visibility === 'public');
						checkAgent(input.visibility !== 'public' || permits(agent, op.payload.actor === 'bot' ? 'agent:bot-public' : 'agent:public'), 403);
						op.payload.visibility = input.visibility;
					} else {
						checkAgent(permits(agent, 'agent:mentions:read') && await this.question(manager, agent, input.id), 404);
						const changed = await manager.update(MiAgentMention, { noteId: input.id, agentId: agent.id, state: 'waiting' }, { state: 'pending' });
						checkAgent(changed.affected, 409);
						op.payload.mentionId = input.id;
						op.payload.actor = agent.bot ? 'bot' : 'owner';
						op.payload.visibility = 'home';
					}
					op.payload.username = op.payload.actor === 'bot' ? agent.bot!.username : owner.username;
					op.status = 'pending';
					if (!agent.settings.review) post = await this.publish(manager, agent, op, owner, files);
				}
			}
			await operations.save(op);
			return this.receipt(op);
		});
		post?.afterCommit?.();
		if (notify) await this.notify(notify).catch(() => { /* persisted for retry */ });
		return result;
	}

	private persona(agent: MiAgent, input: Record<string, string>, avatar?: string): AgentProfile {
		const author = profile(agent);
		if (!input.name && !input.avatar && !input.icon) return author;
		checkAgent(permits(agent, 'agent:profile'), 403);
		checkAgent(!(input.icon && input.avatar));
		if (input.name) {
			validateName(input.name);
			author.name = input.name.trim();
			if (agent.botUserId) this.auth.checkBotName(author.name);
		}
		if (input.icon) {
			checkAgent(agentIcons.includes(input.icon));
			author.icon = input.icon;
			delete author.avatar;
		}
		if (input.avatar) {
			checkAgent(avatar);
			author.avatar = avatar;
		}
		return author;
	}

	// Old self-addressed notes remain accessible. Linked threads have exactly two participants.
	private async directNote(manager: EntityManager, agent: MiAgent, id: string, fromOwner: boolean): Promise<MiNote | null> {
		const note = await manager.findOneBy(MiNote, { id, localOnly: true, visibility: 'specified' });
		if (!note || note.visibleUserIds.length !== 1) return null;
		if (!fromOwner) {
			return note.agent?.id === agent.id && (note.userId === agent.ownerId || note.userId === agent.botUserId) &&
				note.visibleUserIds[0] === agent.ownerId ? note : null;
		}
		if (note.userId !== agent.ownerId || ![agent.ownerId, agent.botUserId].includes(note.visibleUserIds[0])) return null;
		if (note.agent || note.agentTarget?.id !== agent.id || !note.replyId) return null;
		const parent: MiNote | null = await this.directNote(manager, agent, note.replyId, false);
		return parent ? note : null;
	}

	private receipt(op: MiAgentOperation) {
		return { status: op.status, id: op.id, ...(op.noteId ? { noteId: op.noteId } : {}) };
	}

	private async create(agentPost: AgentPost, user: MiUser, text: string, visibility: string, replyId: string | null, recipientId = agentPost.agent?.ownerId ?? user.id) {
		checkAgent(!user.movedToUri && !user.isSuspended && !user.isDeleted, 403);
		const { rateLimitFactor } = await this.roles.getUserPolicies(user.id);
		if (rateLimitFactor > 0) {
			checkAgent(!await this.limiter.limit({ key: 'notes/create', duration: approvalLimit, max: 300 }, user.id, rateLimitFactor), 429);
		}
		// Plain attribution for clients that do not understand the optional agent fields.
		const prefix = agentPost.agent ? '[AI · ' + agentPost.agent.name + '] ' : '';
		const note = await this.notes.fetchAndCreate(user, {
			agentPost, createdAt: new Date(), text: prefix + text, visibility, localOnly: true, replyId,
			fileIds: [], poll: null, renoteId: null, cw: null, visibleUserIds: visibility === 'specified' ? [recipientId] : [], channelId: null, reactionAcceptance: null,
			apMentions: [], apEmojis: [], apHashtags: [],
		});
		checkAgent(note.localOnly && note.visibility === visibility && (note.replyId ?? null) === replyId, 403);
		if (visibility === 'specified') checkAgent(note.visibleUserIds.length === 1 && note.visibleUserIds[0] === recipientId, 403);
		return note;
	}

	// Drive writes use their own connection. Only compensate files created by this
	// operation (force: true), and never remove files after a successful commit.
	private async withUploads<T>(run: (manager: EntityManager, files: MiDriveFile[]) => Promise<T>) {
		const files: MiDriveFile[] = [];
		try {
			return await this.db.transaction(manager => run(manager, files));
		} catch (err) {
			for (const file of files) {
				await this.drive.deleteFile(file).catch(() => console.warn('Failed to remove agent upload', file.id));
			}
			throw err;
		}
	}

	private async upload(manager: EntityManager, bot: MiUser, author: MiUser, images: AgentImage[], files: MiDriveFile[]) {
		const delegated = author.id !== bot.id;
		const profile = delegated ? await manager.findOneByOrFail(MiUserProfile, { userId: author.id }) : null;
		const alwaysSensitive = delegated && (profile?.alwaysMarkNsfw || (await this.roles.getUserPolicies(author.id)).alwaysMarkNsfw);
		for (const image of images) {
			const [path, cleanup] = await createTemp();
			try {
				await writeFile(path, Buffer.from(image.data.split(',')[1], 'base64'));
				await this.drive.addFile({
					user: bot, path, name: 'image-' + (files.length + 1) + '.webp',
					comment: image.alt || null, sensitive: image.sensitive || alwaysSensitive,
					autoSensitive: profile?.autoSensitive, force: true, onStored: file => files.push(file),
				});
			} catch (err) {
				if (!(err instanceof IdentifiableError)) throw err;
				checkAgent(false, 400, 'image_upload_rejected');
			} finally {
				cleanup();
			}
		}
	}

	private async publish(manager: EntityManager, agent: MiAgent, op: MiAgentOperation, owner: MiUser, files: MiDriveFile[]) {
		checkAgent(permits(agent, op.scope) && op.payload?.visibility && op.createdAt.getTime() > Date.now() - approvalLimit, 403);
		const { author, mentionId, text, visibility, actor = 'owner' } = op.payload;
		const user = actor === 'bot' ? agent.bot : owner;
		checkAgent(user && !owner.movedToUri && !owner.isSuspended && !owner.isDeleted, 403);
		checkAgent(!agent.botUserId || (agent.bot && !agent.bot.isDeleted && !agent.bot.isSuspended && !agent.bot.movedToUri), 403);
		checkAgent(mentionId ? actor === (agent.bot ? 'bot' : 'owner') : op.scope === (actor === 'bot' ? 'agent:bot-post' : 'agent:publish'), 403);
		checkAgent(visibility !== 'public' || permits(agent, actor === 'bot' ? 'agent:bot-public' : 'agent:public'), 403);
		if (mentionId) {
			checkAgent(permits(agent, 'agent:mentions:read') && await this.question(manager, agent, mentionId), 403);
			const changed = await manager.update(MiAgentMention, { noteId: mentionId, agentId: agent.id, state: 'pending' }, { state: 'done' });
			checkAgent(changed.affected, 409);
		}
		const post: AgentPost = { manager, agent: author };
		if (op.payload.images) {
			checkAgent(!mentionId && agent.bot && permits(agent, 'agent:images'), 403);
			await this.upload(manager, agent.bot, user, op.payload.images, files);
			checkAgent(files.length === op.payload.images.length, 400, 'image_upload_rejected');
			post.attachments = files;
		}
		const note = await this.create(post, user, text, visibility, mentionId ?? null);
		checkAgent(files.length === note.fileIds.length, 400, 'image_upload_rejected');
		op.noteId = note.id;
		op.status = 'published';
		op.payload = null;
		await manager.save(op);
		return post;
	}

	private async question(manager: EntityManager, agent: MiAgent, id: string) {
		const note = await manager.findOne(MiNote, { where: { id }, relations: { user: true } });
		if (!note?.user || note.agent || note.channelId || note.includeDefault === false) return null;
		if (note.agentTarget) {
			if (note.agentTarget.id !== agent.id || !note.localOnly || note.visibility !== 'home') return null;
		} else if (!agent.botUserId || !note.mentions.includes(agent.botUserId) || !['public', 'home'].includes(note.visibility)) return null;
		const createdAt = this.ids.parse(note.id).date;
		if (shouldHideNoteByTime(note.user.makeNotesHiddenBefore, createdAt) || shouldHideNoteByTime(note.user.makeNotesFollowersOnlyBefore, createdAt)) return null;
		if ((await deniedBotNotes(manager, this.config.host, agent, [note.id])).size) return null;
		return await accepts(manager, agent, note.user) ? note : null;
	}

	private async canAsk(manager: EntityManager, agent: MiAgent, senderId: string) {
		if (agent.ownerId === senderId) return true;
		const sender = await manager.createQueryBuilder(MiUserProfile, 'p').select(['p.userId', 'p.botNotePolicy'])
			.where('p.userId = :senderId', { senderId }).getOneOrFail();
		const policy = sender.botNotePolicy;
		return policy?.mode !== 'none' || (agent.botUserId != null && policy.allowed.includes(agent.botUserId));
	}

	private async suggest(me: MiUser, p: AgentAction) {
		const db = this.db.manager;
		const owner = await db.findOneBy(MiUser, { usernameLower: (p.username ?? me.username).toLowerCase(), host: IsNull(), isSuspended: false, isDeleted: false });
		const agents = [];
		if (owner) {
			const target = owner.isBot ? { botUserId: owner.id } : { ownerId: owner.id };
			for (const agent of await db.findBy(MiAgent, { ...target, state: 'active' })) {
				if (await accepts(db, agent, me) && await this.canAsk(db, agent, me.id)) agents.push({ ...profile(agent), username: owner.username, policy: agent.policy });
			}
		}
		return { agents };
	}
}

export function operationScope(name: string, actor?: string): AgentScope | null {
	switch (name) {
		case 'updateProfile': return 'agent:profile';
		case 'sendOwnerNote': return 'agent:owner-note';
		case 'createNote': return actor === 'bot' ? 'agent:bot-post' : 'agent:publish';
		case 'react': return 'agent:react';
		case 'setMentionPolicy':
		case 'dismissMention': return 'agent:mentions:handle';
		case 'replyToMention': return 'agent:mentions:reply';
		default: return null;
	}
}
