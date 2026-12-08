/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { SummalyResult } from '@misskey-dev/summaly';

const origin = 'https://polytofu.com';

export function getPolytofuResource(input: string) {
	const url = URL.parse(input);
	if (url?.origin !== origin || url.username || url.password) return null;

	const match = /^\/(items|users)\/([a-zA-Z0-9_-]+)(?:\.json)?\/?$/.exec(url.pathname);
	if (!match) return null;

	return { kind: match[1] === 'items' ? 'item' as const : 'user' as const, url: `${origin}/${match[1]}/${match[2]}` };
}

function object(value: unknown): Record<string, unknown> | null {
	return value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
	return typeof value === 'string' ? value.trim() || null : null;
}

function imageUrl(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const url = URL.parse(value);
	return url?.origin === 'https://img.polytofu.com' && !url.username && !url.password ? url.href : null;
}

export function parsePolytofuSummary(resource: NonNullable<ReturnType<typeof getPolytofuResource>>, payload: unknown): SummalyResult | null {
	const data = object(payload);
	if (data?.schemaVersion !== 1 || data.$schema !== `${origin}/schemas/v1/${resource.kind}.json`) return null;

	const isItem = resource.kind === 'item';
	const username = text(data.username);
	const title = text(data.name) ?? (!isItem && username ? `@${username}` : null);
	if (!title) return null;

	let description = text(isItem ? data.description : data.bio);
	let thumbnail = null;
	if (isItem) {
		const lines = description?.split(/\r?\n/);
		if (lines && lines[0].replace(/^#{1,6}\s+/, '') === title) {
			description = text(lines.slice(1).join('\n'));
		}

		if (Array.isArray(data.images)) {
			for (const image of data.images) {
				const entry = object(image);
				thumbnail = imageUrl(entry?.resized) ?? imageUrl(entry?.original);
				if (thumbnail) break;
			}
		}
	} else {
		thumbnail = imageUrl(data.headerImageUrl) ?? imageUrl(data.avatarUrl);
	}

	return {
		url: resource.url,
		title,
		description,
		thumbnail,
		icon: `${origin}/favicon.ico`,
		sitename: 'ぽりとーふ',
		thumbnailStyle: 'summary',
		player: { url: null, width: null, height: null, allow: [] },
		activityPub: null,
		fediverseCreator: null,
	};
}
