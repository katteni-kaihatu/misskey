/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { api, port, post, sendEnvUpdateRequest, signup, waitFire } from '../utils.js';
import { digest, museRedirect, randomKey } from '@/core/agent-protocol.js';
import type { Endpoints } from 'misskey-js';

const server = 'http://127.0.0.1:' + port;
type User = Awaited<ReturnType<typeof signup>>;
type Request = Endpoints['i/agents']['req'];
type SettingsScope = NonNullable<Request['settings']>['scopes'][number];
const settings: NonNullable<Request['settings']> = {
	name: 'Muse', icon: '🪐', review: true, notify: true, scopes: ['agent:owner-note'], thirdParty: false,
};
const flags = ['MISSKEY_AGENTS', 'MISSKEY_AGENT_PUBLISH', 'MISSKEY_AGENT_QUESTIONS'];
const custom = 'https://assistant.example.org/callback';
let owner: User;
let other: User;

async function manage(user: User, params: Request) {
	const res = await api('i/agents', params, user);
	expect(res.status, JSON.stringify(res.body)).toBe(200);
	return res.body as unknown as { redirect: string; agents: { id: string; name: string }[]; items: { id: string; text: string }[]; noteId: string };
}

async function call(token: string, name: string, args: Record<string, unknown> = {}) {
	const res = await fetch(server + '/agent/v1/' + name, {
		method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
		body: JSON.stringify(args),
	});
	return { status: res.status, data: await res.json() as { notes: { id: string; text: string }[]; onboarding: { offerNow: boolean; topics: { id: string }[] }; status: string; id: string; questions: { id: string }[]; replies: { id: string; text: string }[]; noteId: string } };
}

async function begin(s = settings, redirect = museRedirect, id?: string) {
	const state = randomKey();
	const verifier = randomKey();
	const client = { client_id: redirect === museRedirect ? 'muse' : 'custom', redirect_uri: redirect };
	const res = await fetch(server + '/agent/authorize?' + new URLSearchParams({
		...client, state, response_type: 'code', code_challenge_method: 'S256', code_challenge: digest(verifier),
	}), { redirect: 'manual' });
	expect(res.status).toBe(302);
	const key = new URL(res.headers.get('location')!).searchParams.get('grant')!;
	const { redirect: callback } = await manage(owner, { action: 'allow', id, key, settings: s });
	const params = new URL(callback).searchParams;
	expect(params.get('state')).toBe(state);
	const exchange = (codeVerifier = verifier) => fetch(server + '/agent/token', {
		method: 'POST', body: new URLSearchParams({ ...client, code: params.get('code')!, code_verifier: codeVerifier, grant_type: 'authorization_code' }),
	});
	return exchange;
}

async function connect(s = settings, redirect = museRedirect, id?: string) {
	const exchange = await begin(s, redirect, id);
	expect((await exchange(randomKey())).status).toBe(400);
	const tokenResponse = await exchange();
	expect(tokenResponse.status).toBe(200);
	const { access_token: token } = await tokenResponse.json() as { access_token: string };
	const agent = (await manage(owner, { action: 'list' })).agents.find(a => a.name === s.name)!;
	return { agent, token: token as string, exchange };
}

describe('agent connector', () => {
	beforeAll(async () => {
		for (const key of [...flags, 'MISSKEY_AGENT_ISOLATED']) await sendEnvUpdateRequest({ key, value: '1' });
		await sendEnvUpdateRequest({ key: 'MISSKEY_AGENT_CALLBACK', value: custom });
		owner = await signup();
		other = await signup();
	});
	afterAll(async () => {
		for (const key of [...flags, 'MISSKEY_AGENT_ISOLATED', 'MISSKEY_AGENT_CALLBACK']) await sendEnvUpdateRequest({ key, value: '' });
	});

	test('discovery, allowlisted client, PKCE, code reuse and MCP tools', async () => {
		const mcp = server + '/agent/mcp';
		const challenge = await fetch(mcp);
		expect(challenge.status).toBe(401);
		expect(challenge.headers.get('www-authenticate')).toContain('oauth-protected-resource');
		expect((await fetch(server + '/.well-known/oauth-authorization-server/agent')).status).toBe(200);
		const { token, exchange } = await connect({ ...settings, name: 'OAuth test' });
		const message = async (method: string, params = {}) => (await fetch(mcp, {
			method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }),
		})).json() as Promise<{ result: { serverInfo: { name: string }; tools: { name: string }[]; structuredContent: { connected: boolean } } }>;
		expect((await message('initialize')).result).toMatchObject({
			serverInfo: { name: 'gridspace' }, instructions: expect.stringContaining('getConnection'),
		});
		expect((await message('tools/list')).result.tools.map((t: { name: string }) => t.name)).toEqual(['getConnection', 'proposeBotIds', 'sendOwnerNote', 'listOwnerReplies', 'getOperation']);
		expect((await message('tools/list')).result.tools[0]).toMatchObject({ name: 'getConnection', description: expect.stringContaining('onboarding') });
		const first = (await message('tools/call', { name: 'getConnection' })).result;
		expect(first.structuredContent).toMatchObject({
			connected: true, notifyOwner: true, actors: {}, canAttachImages: false,
			onboarding: { offerNow: true, reconnected: false, newlyGranted: [], topics: [{ id: 'direct', question: expect.stringContaining('？') }] },
		});
		expect(first.structuredContent).not.toHaveProperty('mentions');
		expect(first.structuredContent).not.toHaveProperty('homeTimeline');
		expect(await message('tools/call', { name: 'readHomeTimeline' })).toMatchObject({ error: { code: -32602 } });
		expect((await call(token, 'readHomeTimeline')).status).toBe(403);
		expect(JSON.stringify(first)).not.toContain(token);
		// A new transport session is not another OAuth approval.
		await message('initialize');
		expect((await message('tools/call', { name: 'getConnection' })).result.structuredContent).toMatchObject({ onboarding: { offerNow: false } });
		expect((await exchange()).status).toBe(400);
		expect((await call(token, 'getConnection')).status).toBe(401);
	});

	test('profile scope, per-note attribution, idempotency and immutable review snapshots', async () => {
		const avatar = 'data:image/png;base64,' + (await sharp({
			create: { width: 48, height: 24, channels: 3, background: '#334455' },
		}).png().toBuffer()).toString('base64');
		const denied = await connect({ ...settings, name: 'No profile' });
		const update = { requestId: 'profile1', name: 'ネビ', avatar };
		expect((await call(denied.token, 'updateProfile', update)).status).toBe(403);
		expect((await call(denied.token, 'sendOwnerNote', { ...update, text: 'blocked' })).status).toBe(403);
		const { agent, token } = await connect({ ...settings, name: 'Original', scopes: ['agent:profile', 'agent:owner-note', 'agent:publish'] });
		for (const bad of [{ name: '@owner' }, { avatar: 'https://127.0.0.1/icon.png' }, { avatar: 'data:image/svg+xml;base64,AAAA' }, { avatar: 'data:image/png;base64,AAAA' }]) {
			expect((await call(token, 'updateProfile', { requestId: 'invalid', ...bad })).status).toBe(400);
		}
		const result = await call(token, 'updateProfile', update);
		expect(result.status).toBe(200);
		expect((await call(token, 'getConnection')).data).toMatchObject({ name: 'ネビ', agentId: agent.id, hasAvatar: true });
		const pending = await call(token, 'createNote', { requestId: 'first', text: 'photo', visibility: 'home' });
		const direct = await call(token, 'sendOwnerNote', { requestId: 'override', text: 'instance', name: '一度だけ', icon: '🐈' });
		expect((await api('notes/show', { noteId: direct.data.noteId }, owner)).body.agent).toEqual({ id: agent.id, name: '一度だけ', icon: '🐈' });
		expect((await call(token, 'getConnection')).data).toMatchObject({ name: 'ネビ', hasAvatar: true });
		expect((await call(token, 'updateProfile', { requestId: 'profile2', name: 'Next', icon: '🦉' })).status).toBe(200);
		expect((await call(token, 'updateProfile', update)).data).toEqual(result.data);
		expect((await call(token, 'getConnection')).data).toMatchObject({ name: 'Next', hasAvatar: false });
		const { noteId } = await manage(owner, { action: 'accept', id: pending.data.id });
		const posted = (await api('notes/show', { noteId }, owner)).body;
		expect(posted.agent).toMatchObject({ id: agent.id, name: 'ネビ', avatar: expect.stringMatching(/^data:image\/webp;base64,/) });
		expect(posted.text).toBe('[AI · ネビ] photo');
		expect(posted.userId).toBe(owner.id);
		const data = Buffer.from(posted.agent!.avatar!.split(',')[1], 'base64');
		expect(await sharp(data).metadata()).toMatchObject({ width: 96, height: 96, format: 'webp' });
	});

	test('private item, retry, notification, separation and revocation', async () => {
		const { token, agent } = await connect();
		const input = { text: 'private-only-test', requestId: 'p1' };
		const send = () => call(token, 'sendOwnerNote', input);
		const [a, b] = await Promise.all([send(), send()]);
		expect(a.status).toBe(200);
		expect(a.data).toEqual(b.data);
		expect((await call(token, 'sendOwnerNote', { ...input, text: 'changed' })).status).toBe(409);
		expect((await call(token, 'sendOwnerNote', { ...input, ownerId: other.id })).status).toBe(400);
		expect((await call(token, 'createNote', { ...input, visibility: 'home' })).status).toBe(403);
		expect((await api('i', {}, { token })).status).not.toBe(200);
		expect((await manage(owner, { action: 'inbox' })).items).toEqual([]);
		const noteId = a.data.noteId;
		expect(noteId).toBeTruthy();
		const direct = (await api('notes/show', { noteId }, owner)).body;
		expect(direct).toMatchObject({ userId: owner.id, agent: { id: agent.id }, visibility: 'specified', visibleUserIds: [owner.id], localOnly: true });
		await expect.poll(async () => (await api('notes/timeline', {}, owner)).body.map(n => n.id)).toContain(noteId);
		expect(JSON.stringify((await api('notes/show', { noteId }, other)).body)).not.toContain(input.text);
		expect((await manage(other, { action: 'inbox', id: a.data.id })).items).toEqual([]);
		const notifications = await api('i/notifications', {}, owner);
		expect(JSON.stringify(notifications.body)).not.toContain(input.text);
		expect(JSON.stringify(notifications.body)).toContain(a.data.id);
		expect(JSON.stringify(notifications.body)).toContain(noteId);
		expect(JSON.stringify((await api('users/notes', { userId: owner.id }, other)).body)).not.toContain(input.text);
		const ordinary = await api('notes/create', { visibility: 'specified', visibleUserIds: [owner.id], localOnly: true, replyId: noteId, text: 'never shared' }, owner);
		expect(ordinary.status).toBe(200);
		expect((await call(token, 'listOwnerReplies')).data.replies).toEqual([]);
		const reply = { action: 'reply', id: noteId, text: 'private answer' } as const;
		expect((await api('i/agents', reply, other)).status).not.toBe(200);
		const { noteId: replyId } = await manage(owner, reply);
		expect((await api('notes/show', { noteId: replyId }, owner)).body).toMatchObject({
			replyId: noteId, agentTarget: { id: agent.id }, visibility: 'specified', visibleUserIds: [owner.id], localOnly: true,
		});
		expect((await call(token, 'listOwnerReplies')).data.replies).toEqual([{ id: replyId, replyId: noteId, text: reply.text }]);
		const another = await connect({ ...settings, name: 'Second' });
		expect((await call(another.token, 'listOwnerReplies')).data.replies).toEqual([]);
		const answer = { ...input, requestId: 'p2', replyId };
		expect((await call(another.token, 'sendOwnerNote', answer)).status).toBe(404);
		expect((await call(token, 'sendOwnerNote', { ...answer, replyId: noteId })).status).toBe(404);
		const response = await call(token, 'sendOwnerNote', answer);
		expect((await api('notes/show', { noteId: response.data.noteId }, owner)).body).toMatchObject({ replyId, visibility: 'specified', visibleUserIds: [owner.id] });
		expect((await call(token, 'sendOwnerNote', answer)).data).toEqual(response.data);
		expect((await call(token, 'listOwnerReplies')).data.replies).toEqual([]);
		expect((await call(token, 'sendOwnerNote', { ...answer, requestId: 'p3' })).status).toBe(404);
		await manage(owner, { action: 'revoke', id: agent.id });
		expect((await send()).status).toBe(401);
		expect((await api('i/agents', reply, owner)).status).not.toBe(200);
	});

	test('pause invalidates outstanding consent and reconnect rotates credentials', async () => {
		const s = { ...settings, name: 'Reconnect' };
		const { agent, token } = await connect(s);
		expect((await call(token, 'listOwnerReplies')).status).toBe(200);
		const listed = (await api('i/agents', { action: 'list' }, owner)).body.agents?.find(a => a.id === agent.id);
		expect(listed?.settings).not.toHaveProperty('pendingWelcome');
		const initial = await Promise.all([call(token, 'getConnection'), call(token, 'getConnection')]);
		expect(initial.map(x => x.data.onboarding.offerNow).sort()).toEqual([false, true]);
		const exchange = await begin(s, museRedirect, agent.id);
		await manage(owner, { action: 'pause', id: agent.id });
		expect((await exchange()).status).toBe(403);
		expect((await call(token, 'getConnection')).status).toBe(401);
		const replacement = await connect({ ...s, scopes: ['agent:owner-note', 'agent:profile'] }, museRedirect, agent.id);
		expect(replacement.agent.id).toBe(agent.id);
		expect((await call(token, 'getConnection')).status).toBe(401);
		expect((await call(replacement.token, 'getConnection')).data).toMatchObject({
			agentId: agent.id, onboarding: { offerNow: true, reconnected: true, newlyGranted: ['agent:profile'], topics: [{ id: 'profile' }, { id: 'direct' }] },
		});
	});

	test('registration and alternate client discovery', async () => {
		const register = (uri: string) => fetch(server + '/agent/register', {
			method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: [uri], token_endpoint_auth_method: 'none' }),
		});
		expect((await register(custom)).status).toBe(201);
		expect((await register(museRedirect + '?other')).status).toBe(400);
		const spec = await fetch(server + '/agent/openapi.json');
		const apiSpec = await spec.text();
		expect(apiSpec).toContain('sendOwnerNote');
		expect(apiSpec).toContain('onboarding');
	});

	test('notifications can be disabled and consent cannot be escalated by editing', async () => {
		const { token, agent } = await connect({ ...settings, name: 'Quiet', notify: false });
		expect((await call(token, 'getConnection')).data).toMatchObject({ notifyOwner: false });
		const saved = await call(token, 'sendOwnerNote', { requestId: 'silent', text: 'no alert' });
		expect(saved.status).toBe(200);
		expect(JSON.stringify((await api('i/notifications', {}, owner)).body)).not.toContain(saved.data.id);
		const settingsUpdate = { ...settings, scopes: ['agent:publish'] as SettingsScope[] };
		expect((await api('i/agents', { action: 'update', id: agent.id, settings: settingsUpdate }, owner)).status).not.toBe(200);
		expect((await api('i/agents', { action: 'delete', id: saved.data.id }, other)).status).not.toBe(200);
	});

	test('review, follower delivery and independent mute', async () => {
		const { token, agent } = await connect({ ...settings, name: 'Writer', scopes: ['agent:publish'] });
		await api('following/create', { userId: owner.id }, other);
		const input = { requestId: 'n1', text: 'post', visibility: 'home' };
		expect((await call(token, 'createNote', { ...input, visibility: 'public' })).status).toBe(403);
		const pending = await call(token, 'createNote', input);
		expect(pending.status).toBe(202);
		const { noteId } = await manage(owner, { action: 'accept', id: pending.data.id });
		const show = await api('notes/show', { noteId }, other);
		expect(show.body.agent?.id).toBe(agent.id);
		expect(show.body.localOnly).toBe(true);
		expect((await call(token, 'createNote', input)).data.noteId).toBe(noteId);
		const timeline = async () => (await api('notes/timeline', {}, other)).body.map(n => n.id);
		await expect.poll(timeline).toContain(noteId);
		await manage(other, { action: 'mute', target: 'agent:' + agent.id });
		expect(await timeline()).not.toContain(noteId);
		await manage(other, { action: 'unmute', target: 'agent:' + agent.id });
		expect(await timeline()).toContain(noteId);
		for (const target of ['all', 'owner:' + owner.id]) {
			await manage(other, { action: 'mute', target });
			expect(await timeline()).not.toContain(noteId);
			await manage(other, { action: 'unmute', target });
		}
		const next = await call(token, 'createNote', { ...input, requestId: 'n2' });
		await manage(owner, { action: 'revoke', id: agent.id });
		expect((await api('i/agents', { action: 'accept', id: next.data.id }, owner)).status).not.toBe(200);
	});

	test('public publishing needs its own consent and respects owner review', async () => {
		const writer = { ...settings, name: 'Public', scopes: ['agent:publish', 'agent:public'] as SettingsScope[] };
		const { token, agent } = await connect(writer);
		const input = { requestId: 'public', text: 'public post', visibility: 'public' };
		const pending = await call(token, 'createNote', input);
		expect(pending.status).toBe(202);
		const approved = await manage(owner, { action: 'accept', id: pending.data.id });
		expect((await api('notes/show', { noteId: approved.noteId }, other)).body).toMatchObject({
			visibility: 'public', localOnly: true, agent: { id: agent.id },
		});
		const auto = await connect({ ...writer, name: 'Auto', review: false });
		const published = await call(auto.token, 'createNote', input);
		expect(published.data.status).toBe('published');
		expect((await api('notes/show', { noteId: published.data.noteId }, other)).body.visibility).toBe('public');
		await expect.poll(async () => (await api('notes/local-timeline', {}, other)).body.map(n => n.id)).toContain(published.data.noteId);
	});

	test('ID discussion, owner confirmation, distinct authors and permissions, Bot inbox and reactions', async () => {
		const { token, agent } = await connect({
			...settings, name: 'NewBot', review: false,
			scopes: ['agent:owner-note', 'agent:bot-post', 'agent:publish', 'agent:public', 'agent:react', 'agent:mentions:read', 'agent:mentions:handle', 'agent:mentions:reply'],
		});
		const setup = (await call(token, 'getConnection')).data;
		expect(setup.onboarding.topics[0]).toMatchObject({ id: 'botId', guidance: expect.stringContaining('proposeBotIds') });
		expect(setup).not.toHaveProperty('botUsername');
		expect(setup.onboarding.topics.map(t => t.id)).not.toContain('reactions');
		const username = 'bot_' + agent.id.slice(-10);
		const proposal = await call(token, 'proposeBotIds', { username, alternative: owner.username });
		expect(proposal.data).toMatchObject({ suggestions: [{ username, available: true }, { username: owner.username, available: false }] });
		expect((await api('users/show', { username }, owner)).status).not.toBe(200);
		const create = { action: 'createBot', id: agent.id, username } as const;
		expect((await api('i/agents', create, other)).status).not.toBe(200);
		expect((await api('i/agents', { ...create, username: owner.username }, owner)).status).not.toBe(200);
		expect((await api('i/agents', { ...create, action: 'checkBot' }, owner)).body.available).toBe(true);
		await manage(owner, create);
		expect((await api('i/agents', { ...create, username: 'anotherbot' }, owner)).status).not.toBe(200);
		const bot = (await api('users/show', { username }, owner)).body;
		expect(bot).toMatchObject({ isBot: true, name: 'NewBot', agentOwner: owner.username });
		expect((await api('users/show', { userId: owner.id }, owner)).body.agentBots).toContain(username);
		expect((await call(token, 'getConnection')).data).toMatchObject({ botUsername: username, actors: { bot: ['home', 'followers'], owner: ['home', 'followers', 'public'] } });
		const linked = (await call(token, 'getConnection')).data;
		expect(linked).toMatchObject({ review: false, mentions: { canReply: true, canAcceptOthers: false, policy: 'owner', delivery: 'onCheck' } });
		expect(linked.onboarding.topics.map(t => t.id)).toEqual(['identity', 'audience', 'mentions', 'direct', 'reactions', 'review']);
		expect(linked.onboarding.offerNow).toBe(false);
		const post = { requestId: 'p', text: 'bot note', visibility: 'home' };
		expect((await call(token, 'createNote', post)).status).toBe(400);
		expect((await call(token, 'createNote', { ...post, actor: 'bot', visibility: 'public' })).status).toBe(403);
		expect((await call(token, 'createNote', { ...post, actor: 'bot', images: [{ src: 'https://example.org/test.png' }] })).status).toBe(403);
		const noteId = (await call(token, 'createNote', { ...post, actor: 'bot' })).data.noteId;
		expect((await api('notes/show', { noteId }, owner)).body).toMatchObject({ userId: bot.id, agent: { id: agent.id, ownerId: owner.id } });
		expect((await call(token, 'createNote', { ...post, actor: 'owner' })).status).toBe(409);
		const proxy = await call(token, 'createNote', { ...post, actor: 'owner', visibility: 'public', requestId: 'proxy' });
		expect((await api('notes/show', { noteId: proxy.data.noteId }, owner)).body).toMatchObject({ userId: owner.id, agent: { botUsername: username } });

		const dm = await call(token, 'sendOwnerNote', { requestId: 'dm', text: 'private-bot' });
		expect((await api('notes/show', { noteId: dm.data.noteId }, owner)).body).toMatchObject({ userId: bot.id, visibleUserIds: [owner.id], visibility: 'specified' });
		expect((await api('notes/show', { noteId: dm.data.noteId }, other)).body.text).toBeFalsy();
		await expect.poll(async () => (await api('notes/timeline', {}, owner)).body.map(n => n.id)).toContain(dm.data.noteId);
		const answer = await manage(owner, { action: 'reply', id: dm.data.noteId, text: 'private answer' });
		expect((await call(token, 'listOwnerReplies')).data.replies[0]?.id).toBe(answer.noteId);
		expect((await call(token, 'sendOwnerNote', { requestId: 'dm2', replyId: answer.noteId, text: 'Thanks' })).status).toBe(200);
		const prompt = { text: '@' + username + ' Hello', visibility: 'home' } as const;
		const foreign = (await api('notes/create', prompt, other)).body.createdNote;
		const question = (await api('notes/create', prompt, owner)).body.createdNote;
		await expect.poll(async () => (await call(token, 'listMentions')).data.questions.map(x => x.id)).toEqual([question.id]);
		expect((await call(token, 'replyToMention', { requestId: 'other', id: foreign.id, text: 'No' })).status).toBe(404);
		const response = await call(token, 'replyToMention', { requestId: 'reply', id: question.id, text: 'Hi' });
		expect((await api('notes/show', { noteId: response.data.noteId }, owner)).body).toMatchObject({ userId: bot.id, replyId: question.id });
		const reply = (await api('notes/create', { text: 'reply without @', replyId: noteId, visibility: 'public' }, owner)).body.createdNote;
		await expect.poll(async () => (await call(token, 'listMentions')).data.questions.map(x => x.id)).toEqual([reply.id]);
		const reaction = { requestId: 'like', id: question.id, reaction: '👍' };
		expect((await call(token, 'react', reaction)).status).toBe(200);
		expect((await call(token, 'react', reaction)).status).toBe(200);
		expect((await api('notes/reactions', { noteId: question.id }, owner)).body.map(r => r.user.id)).toEqual([bot.id]);
		expect((await call(token, 'react', { ...reaction, actor: 'owner' })).status).toBe(400);
	});

	test('MCP image review, Bot Drive ownership, retries and delegated publication', async () => {
		const options = {
			...settings, name: 'Photos',
			scopes: ['agent:bot-post', 'agent:bot-public', 'agent:publish', 'agent:images'] as SettingsScope[],
		};
		const { token, agent } = await connect(options);
		const src = 'data:image/png;base64,' + (await sharp({
			create: { width: 100, height: 50, channels: 3, background: '#fed012' },
		}).withMetadata().png().toBuffer()).toString('base64');
		const post = { actor: 'bot', visibility: 'public', requestId: 'pic', images: [{ src, alt: 'Yellow' }, { src, alt: 'Hidden', sensitive: true }] };
		const message = async (method: string, params = {}) => (await fetch(server + '/agent/mcp', {
			method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }),
		})).json() as Promise<{ result: { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[]; structuredContent: { id: string; status: string } } }>;
		const schema = async () => (await message('tools/list')).result.tools.find(t => t.name === 'createNote')!.inputSchema.properties;
		expect(await schema()).not.toHaveProperty('images');
		expect((await call(token, 'createNote', post)).status).toBe(403);
		const username = 'im_' + agent.id.slice(-10);
		await manage(owner, { action: 'createBot', username, id: agent.id });
		const bot = (await api('users/show', { username }, owner)).body;
		expect(await schema()).toMatchObject({ images: { maxItems: 4 } });
		const guide = (await call(token, 'getConnection')).data.onboarding;
		expect(guide.topics.map(t => t.id)).toEqual(['identity', 'audience', 'images', 'review']);
		expect((await call(token, 'sendOwnerNote', post)).status).toBe(400);
		for (const images of [[], [null], [{ src, fileId: 'foreign' }], [{ src, sensitive: 'no' }], Array(5).fill({ src }), [{ src: 'http://localhost' }], [{ src: 'data:image/png;base64,AAAA' }]]) {
			expect((await call(token, 'createNote', { ...post, images })).status).toBe(400);
		}
		const pending = (await message('tools/call', { name: 'createNote', arguments: post })).result.structuredContent;
		expect(pending).toMatchObject({ status: 'pending' });
		const review = { action: 'pending', id: pending.id } as const;
		expect((await manage(other, review)).items).toEqual([]);
		const snapshot = (await api('i/agents', review, owner)).body.items?.[0].images;
		expect(snapshot).toMatchObject([{ alt: 'Yellow', sensitive: false }, { alt: 'Hidden', sensitive: true }]);
		const metadata = await sharp(Buffer.from(snapshot![0].data.split(',')[1], 'base64')).metadata();
		expect(metadata).toMatchObject({ format: 'webp', width: 100, height: 50 });
		expect(metadata.exif).toBeUndefined();
		expect((await call(token, 'createNote', post)).data.id).toBe(pending.id);
		expect((await call(token, 'createNote', { ...post, images: [{ src }] })).status).toBe(409);
		const { noteId } = await manage(owner, { action: 'accept', id: pending.id });
		const note = (await api('notes/show', { noteId }, other)).body;
		expect(note).toMatchObject({ userId: bot.id, files: [{ type: 'image/webp', comment: 'Yellow' }, { comment: 'Hidden', isSensitive: true }] });
		expect(note.fileIds[0]).not.toBe(note.fileIds[1]);
		expect((await call(token, 'createNote', post)).data.noteId).toBe(noteId);
		const rejected = await call(token, 'createNote', { ...post, requestId: 'decline' });
		await manage(owner, { action: 'reject', id: rejected.data.id });
		expect((await manage(owner, { action: 'pending', id: rejected.data.id })).items).toEqual([]);
		const auto = await connect({ ...options, review: false }, museRedirect, agent.id);
		const delegated = { ...post, text: 'Photo', actor: 'owner', visibility: 'followers' };
		expect((await api('i/update', { alwaysMarkNsfw: true }, owner)).status).toBe(200);
		const created = await call(auto.token, 'createNote', delegated);
		await api('i/update', { alwaysMarkNsfw: false }, owner);
		expect(created.data.status).toBe('published');
		const proxy = (await api('notes/show', { noteId: created.data.noteId }, owner)).body;
		expect(proxy).toMatchObject({ userId: owner.id, files: [{ comment: 'Yellow', isSensitive: true }, { comment: 'Hidden', isSensitive: true }] });
		// The first test user is a moderator and can inspect the actual Drive owner.
		expect((await api('drive/files/show', { fileId: proxy.fileIds[0] }, owner)).body.userId).toBe(bot.id);
		expect((await api('drive/files/show', { fileId: proxy.fileIds[0] }, other)).status).not.toBe(200);
		expect((await api('notes/create', { text: 'reuse', fileIds: proxy.fileIds }, owner)).status).not.toBe(200);
	});

	test('public questions require both owner and agent consent', async () => {
		const { token, agent } = await connect({
			...settings, name: 'Helper', thirdParty: true, review: false,
			scopes: ['agent:mentions:read', 'agent:mentions:handle', 'agent:mentions:reply'],
		}, custom);
		const ask = { action: 'ask', id: agent.id, text: 'Question?' } as const;
		expect((await api('i/agents', ask, other)).status).not.toBe(200);
		expect((await call(token, 'setMentionPolicy', { requestId: 'policy', policy: 'public' })).status).toBe(200);
		const connection = (await call(token, 'getConnection')).data;
		expect(connection).toMatchObject({ mentions: { policy: 'public', canAcceptOthers: true } });
		expect(connection.onboarding.topics.map(t => t.id)).toContain('mentionPolicy');
		expect(connection.onboarding.topics).toContainEqual(expect.objectContaining({ id: 'review', guidance: '呼びかけへの返信は承認待ちにならない。' }));
		const { noteId } = await manage(other, ask);
		const question = await api('notes/show', { noteId }, other);
		expect(question.body.userId).toBe(other.id);
		expect(question.body.agentTarget).toMatchObject({ id: agent.id, ownerUsername: owner.username });
		expect((await call(token, 'listMentions')).data.questions[0].id).toBe(noteId);
		const reply = { requestId: 'r1', id: noteId, text: 'Response' };
		expect((await call(token, 'replyToMention', reply)).data.status).toBe('published');
		expect((await call(token, 'replyToMention', { ...reply, requestId: 'r2' })).status).not.toBe(200);
		const deleted = await manage(other, ask);
		await api('notes/delete', { noteId: deleted.noteId }, other);
		expect((await call(token, 'listMentions')).data.questions).toEqual([]);
		const blocked = await manage(other, ask);
		await api('blocking/create', { userId: owner.id }, other);
		expect((await call(token, 'replyToMention', { ...reply, requestId: 'r3', id: blocked.noteId })).status).not.toBe(200);
		expect((await call(token, 'listMentions')).data.questions).toEqual([]);
	});

	test('a scoped home read returns only visible text and respects current follows, restrictions and mutes', async () => {
		const author = await signup();
		const reader = { ...settings, name: 'Reader', scopes: ['agent:timeline:read'] as SettingsScope[] };
		const { token, agent } = await connect(reader);
		const read = async () => {
			const response = await call(token, 'readHomeTimeline');
			expect(response.status).toBe(200);
			return response.data.notes;
		};
		expect((await call(token, 'getConnection')).data).toMatchObject({
			actors: {}, homeTimeline: { visibility: ['public', 'home'], delivery: 'onCheck' },
			onboarding: { topics: [{ id: 'timeline' }] },
		});
		expect((await call(token, 'createNote', { text: 'no', visibility: 'home', requestId: 'no' })).status).toBe(403);
		expect((await call(token, 'readHomeTimeline', { userId: author.id })).status).toBe(400);
		const post = async (text: string, options: Omit<Endpoints['notes/create']['req'], 'text'> = {}) => {
			const result = await api('notes/create', { text, ...options }, author);
			expect(result.status).toBe(200);
			return result.body.createdNote;
		};
		const pub = await post('morning');
		expect((await read()).map(n => n.id)).not.toContain(pub.id);
		await api('following/create', { userId: author.id }, owner);
		const home = await post('afternoon', { visibility: 'home' });
		const channel = (await api('channels/create', { name: 'timeline' }, author)).body;
		const excluded = [
			await post('secret channel', { channelId: channel.id }),
			await post('secret mixed', { channelIds: [channel.id], includeDefault: true, clientRequestId: randomUUID() }),
			await post('secret followers', { visibility: 'followers' }),
			await post('secret direct', { visibility: 'specified', visibleUserIds: [owner.id] }),
			await post('secret hidden', { cw: 'CW' }),
			await post('secret quote', { renoteId: pub.id }),
			await post('secret reply', { replyId: pub.id }),
			await post('secret soft'),
			await post('secret hard'),
		];
		expect((await api('i/update', { mutedWords: [['soft']], hardMutedWords: [['hard']] }, owner)).status).toBe(200);
		const items = await read();
		const tools = await fetch(server + '/agent/mcp', {
			method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list' }),
		});
		expect(await tools.json()).toMatchObject({ result: { tools: expect.arrayContaining([
			expect.objectContaining({ name: 'readHomeTimeline', annotations: expect.objectContaining({ readOnlyHint: true }) }),
		]) } });
		expect(items.slice(0, 2)).toEqual([home, pub].map(n => ({
			id: n.id, author: '@' + author.username, text: n.text, createdAt: n.createdAt, visibility: n.visibility,
		})));
		for (const note of excluded) expect(items.map(n => n.id)).not.toContain(note.id);
		expect(JSON.stringify(items)).not.toContain('secret ');
		expect((await api('i/update', { makeNotesFollowersOnlyBefore: 0 }, author)).status).toBe(200);
		expect((await read()).map(n => n.id)).not.toContain(pub.id);
		await api('i/update', { makeNotesFollowersOnlyBefore: null }, author);
		expect((await read()).map(n => n.id)).toContain(pub.id);
		await api('mute/create', { userId: author.id }, owner);
		expect((await read()).map(n => n.id)).not.toContain(pub.id);
		await api('mute/delete', { userId: author.id }, owner);
		await api('following/delete', { userId: author.id }, owner);
		expect((await read()).map(n => n.id)).not.toContain(pub.id);
		await manage(owner, { action: 'revoke', id: agent.id });
		expect((await call(token, 'readHomeTimeline')).status).toBe(401);
	});

	test('the author controls home reads, queued mentions and reactions, including existing notes', async () => {
		const author = await signup();
		const { agent, token } = await connect({
			...settings, name: 'Privacy', thirdParty: true, review: false,
			scopes: ['agent:timeline:read', 'agent:mentions:read', 'agent:mentions:handle', 'agent:mentions:reply', 'agent:react'],
		}, custom);
		const username = 'reader_' + agent.id.slice(-8);
		await manage(owner, { action: 'createBot', id: agent.id, username });
		const bot = (await api('users/show', { username }, owner)).body;
		await call(token, 'setMentionPolicy', { requestId: 'all', policy: 'public' });
		await api('following/create', { userId: author.id }, owner);
		const read = async () => (await call(token, 'readHomeTimeline')).data.notes.map(n => n.id);
		const ordinary = await post(author, { text: 'earlier post' });
		expect(await read()).toContain(ordinary.id);
		expect((await api('i/bot-privacy', { mode: 'mentions' }, author)).body).toEqual({ mode: 'mentions', allowed: [] });
		expect((await api('i/bot-privacy', { allowId: owner.id }, author)).status).toBe(400);
		const human = await post(author, { text: '@' + owner.username + ' hi' });
		const direct = await post(author, { text: '@' + username + ' hello' });
		const ids = await read();
		expect(ids).toContain(direct.id);
		expect(ids).not.toContain(human.id);
		expect(ids).not.toContain(ordinary.id);
		await expect.poll(async () => (await call(token, 'listMentions')).data.questions.map(n => n.id)).toContain(direct.id);
		await api('i/bot-privacy', { mode: 'none' }, author);
		expect((await call(token, 'listMentions')).data.questions).toEqual([]);
		expect((await call(token, 'react', { requestId: 'blocked', id: ordinary.id, reaction: '👍' })).status).toBe(404);
		expect((await call(token, 'replyToMention', { requestId: 'reply', id: direct.id, text: 'no' })).status).not.toBe(200);
		await api('i/bot-privacy', { allowId: bot.id }, author);
		expect(await read()).toContain(ordinary.id);
		await api('i/bot-privacy', { removeId: bot.id }, author);
		await api('i/bot-privacy', { mode: 'none' }, owner);
		const own = await post(owner, { text: 'my own note' });
		const final = await read();
		expect(final).not.toContain(ordinary.id);
		expect(final).toContain(own.id);
		await api('i/bot-privacy', { mode: 'all' }, owner);
	});

	test('regular Bot accounts need an explicit body mention, even for embedded notes and streams', async () => {
		const bot = await signup();
		const author = await signup();
		const person = await signup();
		expect((await api('i/update', { isBot: true }, bot)).body.isBot).toBe(true);
		expect((await api('i/bot-privacy', {}, author)).body).toEqual({ mode: 'all', allowed: [] });
		const hidden = await post(author, { text: 'restricted post' });
		const show = (id: string, user = bot) => api('notes/show', { noteId: id }, user);
		expect((await show(hidden.id)).status).toBe(200);
		const original = await post(bot, { text: 'question' });
		await api('i/bot-privacy', { mode: 'mentions' }, author);
		const reply = await post(author, { text: 'implicit reply', replyId: original.id });
		const cw = await post(author, { text: 'cw body', cw: '@' + bot.username });
		const quote = await post(person, { text: 'quotation', renoteId: hidden.id });
		const allowed = await post(author, { text: '@' + bot.username + ' hello' });
		expect((await show(allowed.id)).status).toBe(200);
		expect((await show(hidden.id, person)).body.text).toBe(hidden.text);
		for (const note of [hidden, cw, reply]) expect((await show(note.id)).status).toBe(400);
		const quoted = await show(quote.id);
		expect(quoted.body.text).toBe('quotation');
		expect(JSON.stringify(quoted.body)).not.toContain(hidden.text);
		const timeline = (await api('users/notes', { userId: author.id }, bot)).body;
		expect(timeline.map(n => n.id)).toEqual([allowed.id]);
		expect((await api('notes/reactions/create', { noteId: hidden.id, reaction: '👍' }, bot)).status).not.toBe(204);
		expect((await api('notes/create', { replyId: hidden.id, text: 'no' }, bot)).status).not.toBe(200);
		expect((await api('notes/create', { renoteId: hidden.id }, bot)).status).not.toBe(200);
		expect(await waitFire(bot, 'localTimeline', () => post(author, { text: 'not for bot' }), msg => msg.body?.text === 'not for bot')).toBe(false);
		expect(await waitFire(bot, 'localTimeline', () => post(author, { text: '@' + bot.username + ' for bot' }), msg => msg.body?.text?.endsWith(' for bot'))).toBe(true);
		await api('i/bot-privacy', { mode: 'none' }, author);
		expect((await show(allowed.id)).status).toBe(400);
		const result = (await api('i/bot-privacy', { allowId: bot.id }, author)).body;
		expect(result.allowed[0].id).toBe(bot.id);
		expect((await show(hidden.id)).status).toBe(200);
		const restricted = await post(author, { visibility: 'followers', text: 'followers' });
		expect((await show(restricted.id)).status).not.toBe(200);
		await api('i/bot-privacy', { removeId: bot.id }, author);
		expect((await show(hidden.id)).status).toBe(400);
		expect((await api('users/show', { userId: author.id }, person)).body).not.toHaveProperty('botNotePolicy');
	}, 30000);
});
