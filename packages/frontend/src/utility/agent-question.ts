/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent } from 'vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const t = i18n.ts._agentConnector;
let available: Promise<boolean> | undefined;

export function canAskAgent() {
	return available ??= misskeyApi('i/agents', { action: 'status' }).then(r => r.questions === true).catch(() => false);
}

function selectOwner() {
	return new Promise<string | undefined>(resolve => {
		const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkUserSelectDialog.vue')), {
			includeSelf: true, localOnly: true,
		}, {
			ok: user => resolve(user.username),
			closed: () => {
				dispose();
				resolve(undefined);
			},
		});
	});
}

export async function askAgent(text?: string, target?: { username: string; id: string }) {
	const username = target?.username ?? await selectOwner();
	if (!username) return false;
	const agents = await misskeyApi('i/agents', { action: 'suggest', username }).then(r => r.agents).catch(() => undefined);
	if (!agents?.length || (target && !agents.some(a => a.id === target.id))) {
		await os.alert({ type: 'info', text: t.noTarget });
		return false;
	}
	const policy = (value?: string) => value === 'public' ? t.policyPublic : value === 'mutual' ? t.policyMutual : t.policyOwner;
	const id = target?.id ?? (await os.select({
		title: '@' + username + ' · ' + t.asking,
		items: agents.map(a => ({ value: a.id, label: a.icon + ' ' + a.name + ' · ' + policy(a.policy) })),
	})).result;
	const agent = agents.find(a => a.id === id);
	if (!agent) return false;
	const title = i18n.tsx._agentConnector.ask({ name: agent.icon + ' ' + agent.name + ' (@' + username + ')' });
	if (text == null) {
		const result = await os.inputText({ title, text: t.publicQuestion, minLength: 1, maxLength: 2000 });
		if (result.canceled) return false;
		text = result.result;
	}
	if (!text?.trim()) return false;
	const confirmed = await os.confirm({ type: 'warning', title, text: t.publicQuestion + '\n\n' + text });
	if (confirmed.canceled) return false;
	try {
		await misskeyApi('i/agents', { action: 'ask', id: agent.id, text });
		os.toast(t.received);
		return true;
	} catch {
		os.alert({ type: 'error', text: t.unavailable });
		return false;
	}
}
