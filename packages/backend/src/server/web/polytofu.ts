/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { SummalyResult } from '@misskey-dev/summaly';
import type { PolytofuItemPreview, PolytofuUserPreview } from 'misskey-js';

const origin = 'https://polytofu.com';

export type PolytofuSummary = SummalyResult & { polytofuItem?: PolytofuItemPreview; polytofuUser?: PolytofuUserPreview };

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

function parsePublicItems(value: unknown): PolytofuUserPreview['items'] {
	const items: PolytofuUserPreview['items'] = [];
	const seen = new Set<string>();
	if (!Array.isArray(value)) return items;

	for (const valueItem of value) {
		const item = object(valueItem);
		const title = text(item?.name);
		const resource = typeof item?.url === 'string' ? getPolytofuResource(item.url) : null;
		if (!title || resource?.kind !== 'item' || seen.has(resource.url)) continue;

		seen.add(resource.url);
		const image = object(item?.image);
		items.push({ url: resource.url, title, thumbnail: imageUrl(image?.resized) ?? imageUrl(image?.original) });
		if (items.length === 5) break;
	}

	return items;
}

function parseItemAuthor(value: unknown): PolytofuItemPreview['author'] {
	const author = object(value);
	const username = text(author?.username);
	const resource = typeof author?.url === 'string' ? getPolytofuResource(author.url) : null;
	if (!username || resource?.kind !== 'user') return null;

	return { url: resource.url, username, name: text(author?.name) ?? username, avatar: imageUrl(author?.avatarUrl) };
}

export function parsePolytofuSummary(resource: NonNullable<ReturnType<typeof getPolytofuResource>>, payload: unknown): PolytofuSummary | null {
	const data = object(payload);
	if (data?.schemaVersion !== 1 || data.$schema !== `${origin}/schemas/v1/${resource.kind}.json`) return null;

	const isItem = resource.kind === 'item';
	const username = text(data.username);
	const title = text(data.name) ?? (!isItem && username ? `@${username}` : null);
	if (!title) return null;

	let description = text(isItem ? data.description : data.bio);
	let thumbnail = null;
	let polytofuItem: PolytofuItemPreview | undefined;
	let polytofuUser: PolytofuUserPreview | undefined;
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
		polytofuItem = {
			category: text(object(data.category)?.name),
			license: text(object(data.license)?.name),
			author: parseItemAuthor(data.author),
		};
	} else {
		const avatar = imageUrl(data.avatarUrl);
		thumbnail = imageUrl(data.headerImageUrl) ?? avatar;
		if (username) {
			const items = parsePublicItems(data.items);
			const totalItems = typeof data.itemsCount === 'number' && Number.isSafeInteger(data.itemsCount) && data.itemsCount >= items.length ? data.itemsCount : null;
			const hasMoreItems = totalItems != null && totalItems > items.length;
			polytofuUser = { username, avatar, items, totalItems, hasMoreItems };
		}
	}

	return {
		url: resource.url,
		title,
		description,
		thumbnail,
		icon: `${origin}/favicon.ico`,
		sitename: 'ポリとーふ',
		thumbnailStyle: 'summary',
		player: { url: null, width: null, height: null, allow: [] },
		activityPub: null,
		fediverseCreator: null,
		...(polytofuItem && { polytofuItem }),
		...(polytofuUser && { polytofuUser }),
	};
}
