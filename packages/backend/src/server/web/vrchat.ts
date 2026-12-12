/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { SummalyResult } from '@misskey-dev/summaly';
import type { VrchatPreview } from 'misskey-js';

const worldIdPattern = /^wrld_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const publicInstance = /^\d{1,10}(?:~group\(grp_[0-9a-f-]{36}\)~groupAccessType\(public\))?(?:~ageGate)?(?:~region\([a-z]{2,4}\))?$/;
const api = 'https://api.vrchat.cloud/api/1';
type WorldLink = { worldId: string; instanceId?: string };
type Link = WorldLink | { shortName: string };
export type VrchatSummary = SummalyResult & { vrchat: VrchatPreview };

export function getVrchatLink(input: string): Link | null {
	const url = URL.parse(input);
	if (!url || url.username || url.password) return null;
	const path = url.pathname.replace(/\/$/, '');
	const short = url.origin === 'https://vrch.at';
	if (!short && url.origin !== 'https://vrchat.com') return null;

	if (short || path.startsWith('/i/')) {
		const name = path.slice(short ? 1 : 3);
		if (short && worldIdPattern.test(name)) return { worldId: name };
		return /^[a-zA-Z0-9_-]{4,32}$/.test(name) ? { shortName: name } : null;
	}

	const launch = path === '/home/launch';
	const worldId = launch ? url.searchParams.get('worldId') : /^\/home\/world\/([^/]+)(?:\/info)?$/.exec(path)?.[1];
	if (!worldId || !worldIdPattern.test(worldId)) return null;
	const instanceId = url.searchParams.get('instanceId');
	// Never send private invite tokens or user IDs to the instance endpoint.
	return launch && instanceId && publicInstance.test(instanceId) ? { worldId, instanceId } : { worldId };
}

export function vrchatWorldUrl(worldId: string): string {
	return `https://vrchat.com/home/world/${worldId}`;
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : null;
const count = (value: unknown): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const text = (value: unknown, limit: number): string | undefined => typeof value === 'string' ? value.trim().slice(0, limit) || undefined : undefined;

function image(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const url = URL.parse(value);
	if (!url || url.origin !== 'https://api.vrchat.cloud' || url.username || url.password) return null;
	if (!/^\/api\/1\/(?:file|image)\/file_[a-f0-9-]{36}\/\d+\/(?:file|\d+)$/.test(url.pathname)) return null;
	return url.origin + url.pathname;
}

export async function fetchVrchatSummary(
	link: Link,
	request: (url: string, redirect: boolean) => Promise<unknown>,
): Promise<VrchatSummary | null> {
	if ('shortName' in link) {
		// Read only Location. Never follow a provider-supplied URL.
		const url = `https://vrchat.com/i/${link.shortName}`;
		const location = await request(url, true);
		const target = typeof location === 'string' ? URL.parse(location, url) : null;
		const resolved = target?.origin === 'https://vrchat.com' ? getVrchatLink(target.href) : null;
		if (!resolved || !('worldId' in resolved)) return null;
		link = resolved;
	}

	const { worldId, instanceId } = link;
	let world: Json | null = null;
	let room: Json | null = null;
	if (instanceId) {
		const data = object(await request(`${api}/instances/${worldId}:${instanceId}`, false).catch(() => null));
		if (data?.worldId === worldId && data.instanceId === instanceId &&
			((data.type === 'public' && data.accessType === 'public') || (data.type === 'group' && data.accessType === 'groupPublic'))) {
			room = data;
			world = object(room.world);
		}
	}
	world ??= object(await request(`${api}/worlds/${worldId}`, false));
	const title = text(world?.name, 256);
	if (!world || world.id !== worldId || world.releaseStatus !== 'public' || !title) return null;

	// Anonymous responses can report zero even when occupancy is unknown.
	const vrchat: VrchatPreview = {
		author: text(world.authorName, 128),
		capacity: count(room?.capacity) ?? count(world.capacity),
		recommendedCapacity: count(room?.recommendedCapacity) ?? count(world.recommendedCapacity),
		visits: count(world.visits),
		favorites: count(world.favorites),
	};
	if (room && instanceId) {
		vrchat.instance = {
			number: instanceId.split('~')[0],
			region: text(room.region, 8)?.toUpperCase(),
			group: room.type === 'group',
			ageGate: room.ageGate === true,
		};
	}

	return {
		url: vrchatWorldUrl(worldId), title, description: text(world.description, 2048) ?? null,
		thumbnail: image(world.imageUrl) ?? image(world.thumbnailImageUrl), thumbnailStyle: 'summary_large_image',
		icon: null, sitename: 'VRChat', player: { url: null, width: null, height: null, allow: [] },
		activityPub: null, fediverseCreator: null, vrchat,
	};
}
