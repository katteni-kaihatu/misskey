/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { getXPostId, parseXPost } from '@/server/web/x-post-preview.js';

const id = '2134770824976691259';
const author = { screen_name: 'VketReal', name: 'Vket' };
const video = { type: 'video', thumbnail_url: 'https://pbs.twimg.com/cover.jpg', url: 'https://video.twimg.com/test.mp4?tag=1', duration: 140.874 };
const status = { id, author, text: '', media: { all: [video] }, possibly_sensitive: false };

describe('X post previews', () => {
	test('normalizes only supported X post permalinks without parsing the ID as a number', () => {
		expect(getXPostId(`https://x.com/vketreal/status/${id}?s=20`)).toBe(id);
		expect(getXPostId(`https://mobile.twitter.com/i/web/status/${id}/video/1`)).toBe(id);
		for (const url of ['https://x.com/user', 'https://x.com.example.org/a/status/1', 'https://x.com/a/status/1x', 'file://x.com/a/status/1', 'bad']) {
			expect(getXPostId(url)).toBeNull();
		}
	});

	test('preserves the thumbnail on a video-only post', () => {
		const result = parseXPost({ code: 200, status }, id);
		expect(result?.description).toBeNull();
		expect(result?.thumbnail).toBe(video.thumbnail_url);
		expect(result?.xPost.media[0]).toMatchObject({ video: video.url, duration: 141 });
		expect(result?.sensitive).toBe(false);
	});

	test('keeps text and photos while discarding third-party media', () => {
		const photo = { type: 'photo', url: 'https://pbs.twimg.com/p.jpg' };
		const result = parseXPost({ code: 200, status: {
			id, author, text: 'hello', media: { all: [photo, { ...video, url: 'https://example.org/v.mp4' }, { ...photo, url: 'https://pbs.twimg.com.example.org/p' }] },
		} }, id);
		expect(result?.description).toBe('hello');
		expect(result?.xPost.media.map(m => m.image)).toEqual([photo.url, video.thumbnail_url]);
		expect(result?.xPost.media[1].video).toBeNull();
		expect(result?.sensitive).toBe(false);
	});

	test('only flags posts explicitly marked as sensitive by FxTwitter', () => {
		const textPost = { id, author, text: 'Text only' };
		expect(parseXPost({ code: 200, status: textPost }, id)?.sensitive).toBe(false);
		expect(parseXPost({ code: 200, status: { ...textPost, possibly_sensitive: false } }, id)?.sensitive).toBe(false);
		expect(parseXPost({ code: 200, status: { ...textPost, possibly_sensitive: true } }, id)?.sensitive).toBe(true);
	});

	test('rejects missing, mismatched and empty posts', () => {
		expect(parseXPost({ code: 404, status }, id)).toBeNull();
		expect(parseXPost({ code: 200, status }, '123')).toBeNull();
		expect(parseXPost({ code: 200, status: { id, author } }, id)).toBeNull();
	});

	test('drops invalid dates and never treats blob URLs as CDN resources', () => {
		const result = parseXPost({ code: 200, status: {
			...status, created_timestamp: 1e20, media: { all: [{ ...video, url: 'blob:' + video.url }] },
		} }, id);
		expect(result?.xPost.createdAt).toBeNull();
		expect(result?.xPost.media[0].video).toBeNull();
	});
});
