/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { SummalyResult } from '@misskey-dev/summaly';

export function getXPostId(url: string): string | null {
	if (!URL.canParse(url)) return null;
	const { protocol, hostname, pathname, username, password, port } = new URL(url);
	if (!['https:', 'http:'].includes(protocol) || username || password || port) return null;
	if (!/^(?:(?:mobile|www)\.)?(?:twitter|x)\.com$/.test(hostname)) return null;
	return pathname.match(/^\/(?:\w+|i\/web)\/status(?:es)?\/(\d{1,20})(?:\/(?:photo|video)\/\d+)?\/?$/)?.[1] ?? null;
}

function mediaUrl(value: unknown, host: string): string | null {
	if (typeof value !== 'string' || !URL.canParse(value)) return null;
	const url = new URL(value);
	return url.protocol === 'https:' && url.host === host && !url.username && !url.password ? url.href : null;
}

type FxMedia = {
	type?: string;
	url?: string;
	thumbnail_url?: string;
	duration?: number;
	altText?: string;
};

export type FxResponse = {
	code?: number;
	status?: {
		id?: string;
		author?: { name?: string; screen_name?: string; avatar_url?: string };
		text?: string;
		created_timestamp?: number;
		possibly_sensitive?: boolean;
		media?: { all?: FxMedia[] };
	};
};

export function parseXPost(data: FxResponse, id: string) {
	const post = data?.status;
	const author = post?.author;
	const handle = author?.screen_name;
	if (data?.code !== 200 || !post || post.id !== id || typeof handle !== 'string' || !/^\w{1,15}$/.test(handle)) return null;

	const media = [];
	for (const item of Array.isArray(post.media?.all) ? post.media.all.slice(0, 4) : []) {
		const photo = item?.type === 'photo';
		const image = mediaUrl(photo ? item.url : item?.thumbnail_url, 'pbs.twimg.com');
		if (!image) continue;
		const video = photo ? null : mediaUrl(item.url, 'video.twimg.com');
		media.push({
			image,
			video: video && new URL(video).pathname.endsWith('.mp4') ? video : null,
			duration: typeof item.duration === 'number' && item.duration > 0 ? Math.round(item.duration) : null,
			alt: typeof item.altText === 'string' ? item.altText : '',
		});
	}

	const text = typeof post.text === 'string' ? post.text.trim() : '';
	if (!text && !media.length) return null;
	const summary: SummalyResult = {
		url: `https://x.com/${handle}/status/${id}`,
		title: typeof author?.name === 'string' && author.name ? author.name : handle,
		sitename: 'X',
		description: text || null,
		icon: mediaUrl(author?.avatar_url, 'pbs.twimg.com'),
		thumbnail: media[0]?.image ?? null,
		thumbnailStyle: 'summary_large_image',
		player: { url: null, width: null, height: null, allow: [] },
		sensitive: post.possibly_sensitive !== false,
		activityPub: null,
		fediverseCreator: null,
	};

	const createdAt = typeof post.created_timestamp === 'number' ? post.created_timestamp * 1000 : NaN;
	return {
		...summary,
		xPost: {
			handle,
			createdAt: Number.isNaN(new Date(createdAt).getTime()) ? null : createdAt,
			media,
		},
	};
}
