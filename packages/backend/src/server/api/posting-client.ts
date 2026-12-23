/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiAccessToken } from '@/models/AccessToken.js';

const webClients = new Map([
	['ios', 'Web(iOS)'],
	['android', 'Web(Android)'],
	['mac', 'Web(Mac)'],
	['pc', 'Web(PC)'],
	['web', 'Web'],
]);

// Display only. Neither the MiAuth name nor the browser platform proves client identity.
export function getPostingClient(token: Pick<MiAccessToken, 'session' | 'fetched' | 'name'> | null, headers?: Record<string, string> | null): string | null {
	if (token == null) return webClients.get(headers?.['x-misskey-web-platform'] ?? '') ?? null;

	// Manual tokens, plugins and OAuth client IDs also use name. Never publish those.
	if (!token.session || !token.fetched || !token.name) return null;
	return token.name.replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, ' ').trim() || null;
}
