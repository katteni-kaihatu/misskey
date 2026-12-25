/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash, createHmac, randomBytes } from 'node:crypto';

export const museRedirect = 'https://agent.meta.ai/api/hatch/oauth/callback';
export const randomKey = () => randomBytes(32).toString('base64url');
export const digest = (s: string) => createHash('sha256').update(s).digest('base64url');
export const agentEnabled = () => process.env.MISSKEY_AGENTS === '1';
export const publishEnabled = () => agentEnabled() && process.env.MISSKEY_AGENT_PUBLISH === '1';
export const questionsEnabled = () => publishEnabled() && process.env.MISSKEY_AGENT_QUESTIONS === '1';

export class AgentError extends Error {
	constructor(public status: number, message: string) {
		super(message);
	}
}

export function checkAgent(ok: unknown, status = 400, message = 'invalid_request'): asserts ok {
	if (!ok) throw new AgentError(status, message);
}

export type AgentScope = 'agent:timeline:read' | 'agent:images' | 'agent:bot-post' | 'agent:bot-public' | 'agent:react' | 'agent:owner-note' | 'agent:publish' | 'agent:public' | 'agent:profile' | 'agent:mentions:read' | 'agent:mentions:handle' | 'agent:mentions:reply';
export type Client = { id: string; name: string; redirect: string; isolated: boolean };

export function agentClients(): Client[] {
	const clients = [{ id: 'muse', name: 'Muse', redirect: museRedirect, isolated: false }];
	// An administrator may register a second public PKCE client. Never trust a client-supplied label.
	const redirect = process.env.MISSKEY_AGENT_CALLBACK;
	if (redirect && /^https:\/\/[^#]+$/.test(redirect) && URL.canParse(redirect) && redirect !== museRedirect) {
		const url = new URL(redirect);
		if (!url.username && !url.password && url.origin !== new URL(museRedirect).origin) {
			clients.push({ id: 'custom', name: url.hostname, redirect, isolated: process.env.MISSKEY_AGENT_ISOLATED === '1' });
		}
	}
	return clients;
}

export function agentWebhook(a: { clientId: string; redirect: string }) {
	const endpoint = process.env.MISSKEY_AGENT_WEBHOOK_URL;
	const secret = process.env.MISSKEY_AGENT_WEBHOOK_SECRET;
	if (a.clientId !== 'custom' || !endpoint || !secret || secret.length < 32 || !URL.canParse(endpoint)) return null;
	const url = new URL(endpoint);
	if (url.protocol !== 'https:' || url.origin !== new URL(a.redirect).origin || url.username || url.password || url.hash) return null;
	return { endpoint, secret };
}

export function agentWakeRequest(eventId: string, secret: string) {
	const body = JSON.stringify({ eventId });
	const timestamp = Math.floor(Date.now() / 1000).toString();
	const signature = createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex');
	return {
		body, method: 'POST', redirect: 'error' as const, timeout: 3000, size: 1024,
		headers: { 'Content-Type': 'application/json', 'X-Agent-Time': timestamp, 'X-Agent-Signature': signature },
	};
}

export function agentScopes(): AgentScope[] {
	const scopes: AgentScope[] = ['agent:owner-note', 'agent:profile', 'agent:timeline:read'];
	if (publishEnabled()) scopes.push('agent:images', 'agent:publish', 'agent:public', 'agent:bot-post', 'agent:bot-public', 'agent:react');
	if (questionsEnabled()) scopes.push('agent:mentions:read', 'agent:mentions:handle', 'agent:mentions:reply');
	return scopes;
}

export function validateAgentRequest(q: Record<string, string>, resource: string) {
	const client = agentClients().find(c => c.id === q.client_id && c.redirect === q.redirect_uri);
	checkAgent(client && q.response_type === 'code');
	checkAgent(typeof q.state === 'string' && q.state.length > 0 && q.state.length <= 2048);
	checkAgent(q.code_challenge_method === 'S256' && typeof q.code_challenge === 'string' && /^[\w-]{43}$/.test(q.code_challenge));
	checkAgent(q.resource == null || q.resource === resource);
	const available = agentScopes();
	const scopes = q.scope == null || q.scope === '' ? available : q.scope.split(' ');
	checkAgent(scopes.every(s => available.some(a => s === a)), 400, 'invalid_scope');
	const name = q.agent_name;
	const avatar = q.agent_avatar;
	if (name != null) checkAgent(name.length > 0 && name.length <= 32);
	// Only inline thumbnails at authorization time. Never fetch a URL from an unauthenticated request.
	if (avatar != null) checkAgent(avatar.length <= 4096 && avatar.startsWith('data:image/'));
	return { client, name, avatar, state: q.state, challenge: q.code_challenge, scopes: available.filter(s => scopes.includes(s)), resource };
}

export function connectionInfo(name: string, scopes: AgentScope[], review: boolean) {
	return { name, scopes, review, connected: true };
}
