/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { DataSource, In, IsNull, LessThan, MoreThan, type EntityManager } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { MiAgent, MiAgentMention, MiAgentMute, MiAgentOperation, type AgentProfile, type AgentSettings } from '@/models/Agent.js';
import { MiUser } from '@/models/User.js';
import { MiNote } from '@/models/Note.js';
import { MiBlocking } from '@/models/Blocking.js';
import { MiFollowing } from '@/models/Following.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';
import { RoleService } from './RoleService.js';
import { IdService } from './IdService.js';
import { NoteCreateService, type AgentPost } from './NoteCreateService.js';
import { NotificationService } from './NotificationService.js';
import { HttpRequestService } from './HttpRequestService.js';
import { AgentAuthService, agentIcons, invalidateAgent, validateName, validateSettings } from './AgentAuthService.js';
import { agentAvatar } from './agent-avatar.js';
import { agentClients, agentEnabled, agentScopes, agentWebhook, agentWakeRequest, checkAgent, connectionInfo, digest, questionsEnabled, randomKey, type AgentScope } from './agent-protocol.js';

const profile = (a: MiAgent): AgentProfile => ({ id: a.id, name: a.settings.name, icon: a.settings.icon, ...(a.settings.avatar ? { avatar: a.settings.avatar } : {}) });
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
		private roles: RoleService,
		private ids: IdService,
		private auth: AgentAuthService,
		private notifications: NotificationService,
		private http: HttpRequestService,
		private notes: NoteCreateService,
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
			const row = await manager.findOneBy(MiAgentMention, { noteId: m.noteId, state: 'waiting', wakeAt: LessThan(new Date()) });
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
		return agent;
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
			const agents = await db.findBy(MiAgent, { ownerId });
			const review = p.key ? await this.auth.review(p.key) : undefined;
			const mutes = await db.findBy(MiAgentMute, { viewerId: ownerId });
			const mutedAgents = await db.findBy(MiAgent, { id: In(mutes.filter(m => m.target.startsWith('agent:')).map(m => m.target.slice(6))) });
			const mutedOwners = await db.find(MiUser, {
				select: { username: true, id: true },
				where: { id: In(mutes.filter(m => m.target.startsWith('owner:')).map(m => m.target.slice(6))) },
			});
			const muteLabels = [
				...mutedAgents.filter(a => a.settings.scopes.some(scope => scope === 'agent:publish' || scope === 'agent:mentions:reply'))
					.map(a => ({ target: 'agent:' + a.id, name: a.settings.icon + ' ' + a.settings.name })),
				...mutedOwners.map(u => ({ target: 'owner:' + u.id, name: '@' + u.username })),
			];
			return {
				legacyInbox: !review && await db.existsBy(MiAgentOperation, { agentId: In(agents.map(a => a.id)), status: 'saved', noteId: IsNull() }),
				review, icons: agentIcons, muteLabels, scopes: agentScopes(), mutes: mutes.map(m => m.target),
				agents: agents.filter(a => !review || (a.clientId === review.client.id && a.redirect === review.client.redirect)).map(a => ({
					...profile(a), settings: a.settings, state: a.state === 'active' && !active(a) ? 'expired' : a.state,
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
			}, order: { id: 'DESC' }, take: 30 });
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
		let post: AgentPost | undefined;
		const result = await this.db.transaction(async manager => {
			if (p.action === 'reply') {
				const note = await manager.findOneBy(MiNote, { id, userId: me.id, visibility: 'specified' });
				checkAgent(note?.agent && p.text?.trim(), 404);
				const agent = await this.lock(manager, note.agent.id);
				checkAgent(agent.ownerId === ownerId && permits(agent, 'agent:owner-note') && await this.directNote(manager, agent, id, false), 403);
				post = { manager, target: { ...profile(agent), ownerUsername: me.username } };
				const reply = await this.create(post, me, p.text!, 'specified', id);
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
				checkAgent(p.text && p.text.trim() && await this.accepts(manager, agent, me), 403);
				const owner = agent.ownerId === me.id ? me : await this.enabledUser(manager, agent.ownerId);
				checkAgent(owner, 403);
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
				post = await this.publish(manager, agent, op, me);
				return { noteId: op.noteId! };
			}
			const agent = await this.lock(manager, id);
			checkAgent(agent.ownerId === ownerId, 404);
			if (p.action === 'update') {
				const s = p.settings;
				checkAgent(s && (!s.thirdParty || agent.settings.thirdParty) && (s.review || !agent.settings.review), 403);
				validateSettings(s, agent.settings.scopes, !!registered(agent)?.isolated);
				if (s.avatar && s.avatar !== agent.settings.avatar) s.avatar = await agentAvatar(s.avatar);
				if (s.scopes.length !== agent.settings.scopes.length || s.review !== agent.settings.review || s.thirdParty !== agent.settings.thirdParty) {
					await invalidateAgent(manager, agent);
					agent.policy = 'owner';
				}
				agent.settings = s;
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
		post?.afterCommit?.();
		return result;
	}

	public async authenticate(token: string) {
		checkAgent(agentEnabled() && /^agent_[\w-]{43}$/.test(token), 401, 'invalid_token');
		const agent = await this.db.manager.findOneBy(MiAgent, { tokenDigest: digest(token) });
		checkAgent(agent && active(agent) && await this.enabledUser(this.db.manager, agent.ownerId), 401, 'invalid_token');
		return agent;
	}

	public async invoke(initial: MiAgent, name: string, input: Record<string, string>) {
		let post: AgentPost | undefined;
		let notify: MiAgentOperation | undefined;
		let avatar: string | undefined;
		// Never hold a database lock during a remote fetch. Recheck the grant and
		// the operation receipt under the lock below, including on concurrent retries.
		if (input.avatar) {
			const scope = operationScope(name);
			checkAgent(scope && permits(initial, scope) && permits(initial, 'agent:profile'), 403);
			checkAgent(!input.icon && typeof input.requestId === 'string' && /^[\w.-]{1,96}$/.test(input.requestId));
			if (!await this.db.manager.existsBy(MiAgentOperation, { connection: initial.connection, requestId: input.requestId })) {
				checkAgent(!await this.limiter.limit({ key: 'agent/avatar', duration: 60000, max: 8 }, initial.ownerId), 429, 'rate_limited');
				avatar = await agentAvatar(input.avatar, this.http);
			}
		}
		const result = await this.db.transaction(async manager => {
			const agent = await this.lock(manager, initial.id);
			const owner = await this.enabledUser(manager, agent.ownerId);
			checkAgent(owner && active(agent) && initial.connection === agent.connection && initial.tokenDigest === agent.tokenDigest, 401);
			await manager.update(MiAgent, agent.id, { lastUsedAt: new Date() });
			if (name === 'getConnection') return { agentId: agent.id, hasAvatar: !!agent.settings.avatar, icon: agent.settings.icon, ...connectionInfo(agent.settings.name, agent.settings.scopes.filter(s => permits(agent, s)), agent.settings.review) };
			if (name === 'getOperation') {
				const op = await manager.findOneBy(MiAgentOperation, { id: input.id, connection: agent.connection });
				checkAgent(op && permits(agent, op.scope), 404);
				return this.receipt(op);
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
					else await manager.delete(MiAgentMention, item.noteId);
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
					else await manager.delete(MiAgentMention, item.noteId);
				}
				return { questions, before: items.at(-1)?.noteId };
			}

			const scope = operationScope(name);
			checkAgent(scope && permits(agent, scope), 403);
			checkAgent(typeof input.requestId === 'string' && /^[\w.-]{1,96}$/.test(input.requestId));
			const hash = digest(JSON.stringify([name, Object.entries(input).sort()]));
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
				await manager.update(MiAgent, agent.id, { settings: agent.settings });
			} else if (name === 'setMentionPolicy') {
				checkAgent(input.policy === 'owner' || ((input.policy === 'mutual' || input.policy === 'public') && agent.settings.thirdParty && registered(agent)?.isolated), 403);
				await manager.update(MiAgent, agent.id, { policy: input.policy });
			} else if (name === 'dismissMention') {
				const changed = await manager.update(MiAgentMention, { noteId: input.id, agentId: agent.id, state: 'waiting' }, { state: 'done' });
				checkAgent(changed.affected, 404);
			} else {
				checkAgent(input.text?.trim() && input.text.length <= 2000);
				op.payload = { text: input.text, author: this.persona(agent, input, avatar) };
				if (scope === 'agent:owner-note') {
					if (input.replyId) {
						checkAgent(await this.directNote(manager, agent, input.replyId, true), 404);
						const changed = await manager.update(MiAgentMention, { noteId: input.replyId, agentId: agent.id, state: 'private' }, { state: 'done' });
						checkAgent(changed.affected, 404);
					}
					post = { manager, agent: op.payload.author };
					const note = await this.create(post, owner, input.text, 'specified', input.replyId ?? null);
					op.noteId = note.id;
					op.payload = null;
					op.status = 'saved';
					op.notify = agent.settings.notify;
					if (op.notify) notify = op;
				} else {
					if (scope === 'agent:publish') {
						checkAgent(input.visibility === 'home' || input.visibility === 'followers' || input.visibility === 'public');
						checkAgent(input.visibility !== 'public' || permits(agent, 'agent:public'), 403);
						op.payload.visibility = input.visibility;
					} else {
						checkAgent(permits(agent, 'agent:mentions:read') && await this.question(manager, agent, input.id), 404);
						const changed = await manager.update(MiAgentMention, { noteId: input.id, agentId: agent.id, state: 'waiting' }, { state: 'pending' });
						checkAgent(changed.affected, 409);
						op.payload.mentionId = input.id;
						op.payload.visibility = 'home';
					}
					op.status = 'pending';
					if (!agent.settings.review) post = await this.publish(manager, agent, op, owner);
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

	// A private thread is always local, authored by and addressed solely to its owner.
	private async directNote(manager: EntityManager, agent: MiAgent, id: string, fromOwner: boolean): Promise<MiNote | null> {
		const note = await manager.findOneBy(MiNote, { id, userId: agent.ownerId, localOnly: true, visibility: 'specified' });
		if (!note || note.visibleUserIds.length !== 1 || note.visibleUserIds[0] !== agent.ownerId) return null;
		if (!fromOwner) return note.agent?.id === agent.id ? note : null;
		if (note.agent || note.agentTarget?.id !== agent.id || !note.replyId) return null;
		const parent: MiNote | null = await this.directNote(manager, agent, note.replyId, false);
		return parent ? note : null;
	}

	private receipt(op: MiAgentOperation) {
		return { status: op.status, id: op.id, ...(op.noteId ? { noteId: op.noteId } : {}) };
	}

	private async create(agentPost: AgentPost, user: MiUser, text: string, visibility: string, replyId: string | null) {
		checkAgent(!user.movedToUri && !user.isSuspended && !user.isDeleted, 403);
		const { rateLimitFactor } = await this.roles.getUserPolicies(user.id);
		if (rateLimitFactor > 0) {
			checkAgent(!await this.limiter.limit({ key: 'notes/create', duration: approvalLimit, max: 300 }, user.id, rateLimitFactor), 429);
		}
		// Plain attribution for clients that do not understand the optional agent fields.
		const prefix = agentPost.agent ? '[AI · ' + agentPost.agent.name + '] ' : '';
		const note = await this.notes.fetchAndCreate(user, {
			agentPost, createdAt: new Date(), text: prefix + text, visibility, localOnly: true, replyId,
			fileIds: [], poll: null, renoteId: null, cw: null, visibleUserIds: visibility === 'specified' ? [user.id] : [], channelId: null, reactionAcceptance: null,
			apMentions: [], apEmojis: [], apHashtags: [],
		});
		checkAgent(note.localOnly && note.visibility === visibility && (note.replyId ?? null) === replyId, 403);
		if (visibility === 'specified') checkAgent(note.visibleUserIds.length === 1 && note.visibleUserIds[0] === user.id, 403);
		return note;
	}

	private async publish(manager: EntityManager, agent: MiAgent, op: MiAgentOperation, owner: MiUser) {
		checkAgent(permits(agent, op.scope) && op.payload?.visibility && op.createdAt.getTime() > Date.now() - approvalLimit, 403);
		const { author, mentionId, text, visibility } = op.payload;
		checkAgent(visibility !== 'public' || permits(agent, 'agent:public'), 403);
		if (mentionId) {
			checkAgent(permits(agent, 'agent:mentions:read') && await this.question(manager, agent, mentionId), 403);
			const changed = await manager.update(MiAgentMention, { noteId: mentionId, agentId: agent.id, state: 'pending' }, { state: 'done' });
			checkAgent(changed.affected, 409);
		}
		const post: AgentPost = { manager, agent: author };
		const note = await this.create(post, owner, text, visibility, mentionId ?? null);
		op.noteId = note.id;
		op.status = 'published';
		op.payload = null;
		await manager.save(op);
		return post;
	}

	private async accepts(manager: EntityManager, agent: MiAgent, sender: MiUser) {
		if (!questionsEnabled() || !permits(agent, 'agent:mentions:read') || sender.host || sender.isSuspended || sender.isDeleted || sender.isBot) return false;
		const ownerId = agent.ownerId;
		if (ownerId === sender.id) return true;
		if (!agent.settings.thirdParty || !registered(agent)?.isolated || agent.policy === 'owner' || !await this.enabledUser(manager, ownerId)) return false;
		if (await manager.existsBy(MiBlocking, [
			{ blockerId: sender.id, blockeeId: ownerId }, { blockerId: ownerId, blockeeId: sender.id },
		])) return false;
		if (agent.policy === 'public') return true;
		return await manager.countBy(MiFollowing, [
			{ followerId: sender.id, followeeId: ownerId }, { followerId: ownerId, followeeId: sender.id },
		]) === 2;
	}

	private async question(manager: EntityManager, agent: MiAgent, id: string) {
		const note = await manager.findOne(MiNote, { where: { id }, relations: { user: true } });
		if (!note?.user || note.agent || note.agentTarget?.id !== agent.id || !note.localOnly || note.visibility !== 'home') return null;
		const createdAt = this.ids.parse(note.id).date;
		if (shouldHideNoteByTime(note.user.makeNotesHiddenBefore, createdAt) || shouldHideNoteByTime(note.user.makeNotesFollowersOnlyBefore, createdAt)) return null;
		return await this.accepts(manager, agent, note.user) ? note : null;
	}

	private async suggest(me: MiUser, p: AgentAction) {
		const db = this.db.manager;
		const owner = await db.findOneBy(MiUser, { usernameLower: (p.username ?? me.username).toLowerCase(), host: IsNull(), isSuspended: false, isDeleted: false });
		const agents = [];
		if (owner) {
			for (const agent of await db.findBy(MiAgent, { ownerId: owner.id, state: 'active' })) {
				if (await this.accepts(db, agent, me)) agents.push({ ...profile(agent), username: owner.username, policy: agent.policy });
			}
		}
		return { agents };
	}
}

export function operationScope(name: string): AgentScope | null {
	switch (name) {
		case 'updateProfile': return 'agent:profile';
		case 'sendOwnerNote': return 'agent:owner-note';
		case 'createNote': return 'agent:publish';
		case 'setMentionPolicy':
		case 'dismissMention': return 'agent:mentions:handle';
		case 'replyToMention': return 'agent:mentions:reply';
		default: return null;
	}
}
