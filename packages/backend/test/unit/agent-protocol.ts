/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { agentClients, agentWakeRequest, agentWebhook, connectionInfo, digest, museRedirect, randomKey, validateAgentRequest } from '@/core/agent-protocol.js';

const resource = 'https://example.org/agent/mcp';
const q = { client_id: 'muse', redirect_uri: museRedirect, state: randomKey(), response_type: 'code',
	code_challenge: digest(randomKey()), code_challenge_method: 'S256', resource, scope: 'agent:owner-note' };

describe('Agent OAuth', () => {
	test('read-only connection result contains no owner credentials', () => {
		const { client, scopes } = validateAgentRequest(q, resource);
		expect(connectionInfo(client.name, scopes, true)).toEqual({ name: 'Muse', connected: true, review: true, scopes: ['agent:owner-note'] });
	});

	test.each([{ client_id: 'other' }, { redirect_uri: museRedirect + '/extra' }, { state: '' }, { code_challenge_method: 'plain' },
		{ code_challenge: 'short' }, { scope: 'agent:owner-note write:notes' }, { resource: 'https://example.org/api' }])('reject %o', delta => {
		expect(() => validateAgentRequest({ ...q, ...delta }, resource)).toThrow();
	});
});

describe('Custom agent wake-up', () => {
	const destination = { clientId: 'custom', redirect: 'https://assistant.example.org/oauth' };
	const endpoint = 'https://assistant.example.org/wake';
	const secret = randomKey();
	afterEach(() => { vi.unstubAllEnvs(); });

	test('only allow the configured HTTPS origin and a dedicated secret', () => {
		vi.stubEnv('MISSKEY_AGENT_WEBHOOK_URL', endpoint);
		vi.stubEnv('MISSKEY_AGENT_WEBHOOK_SECRET', 'short');
		expect(agentWebhook(destination)).toBeNull();
		vi.stubEnv('MISSKEY_AGENT_WEBHOOK_SECRET', secret);
		expect(agentWebhook(destination)).toEqual({ endpoint, secret });
		expect(agentWebhook({ ...destination, clientId: 'muse' })).toBeNull();
		for (const uri of ['http://assistant.example.org/wake', 'https://other.example.org/wake', endpoint + '#x', 'https://user@assistant.example.org']) {
			vi.stubEnv('MISSKEY_AGENT_WEBHOOK_URL', uri);
			expect(agentWebhook(destination)).toBeNull();
		}
	});

	test('the Muse callback cannot be registered as an isolated third-party client', () => {
		vi.stubEnv('MISSKEY_AGENT_CALLBACK', museRedirect + '?source=other');
		vi.stubEnv('MISSKEY_AGENT_ISOLATED', '1');
		expect(agentClients().map(c => c.id)).toEqual(['muse']);
	});

	test('signs a timestamp and only the event ID, refuses redirects', () => {
		const eventId = randomKey();
		const { body, headers, redirect } = agentWakeRequest(eventId, secret);
		expect(JSON.parse(body)).toEqual({ eventId });
		expect(redirect).toBe('error');
		const signed = [headers['X-Agent-Time'], body].join('.');
		expect(headers['X-Agent-Signature']).toBe(createHmac('sha256', secret).update(signed).digest('hex'));
	});
});
