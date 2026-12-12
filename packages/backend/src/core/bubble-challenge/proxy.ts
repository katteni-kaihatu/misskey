/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { ApiError } from '@/server/api/error.js';
import type { SchemaType } from '@/misc/json-schema.js';
import type { challengeResponseSchema } from './contracts.js';

export async function bubbleWorkerCommand<T = SchemaType<typeof challengeResponseSchema>>(body: Record<string, unknown>): Promise<T> {
	const secret = process.env.BUBBLE_WORKER_SECRET;
	if (!secret) throw new ApiError({ id: 'e627488c-ec33-458e-a42f-8c480c20725c', code: 'BUBBLE_UNAVAILABLE', message: 'チャレンジは現在準備中です。' });
	try {
		const response = await fetch(`${process.env.BUBBLE_WORKER_URL ?? 'http://127.0.0.1:54831'}/command`, {
			method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bubble-Secret': secret },
			body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
		});
		const data = await response.json() as T & { error?: string; notFound?: boolean };
		if (!response.ok && data.notFound) throw new ApiError({ id: '031ddb10-b623-49f2-ba84-8ff0368b6f84', code: 'BUBBLE_GAME_NOT_FOUND', message: data.error ?? 'この試合は見つかりません。' });
		if (!response.ok) throw new ApiError({ id: 'b4f3e891-e3d0-40b1-84e2-83d27c19091d', code: 'BUBBLE_GAME_ERROR', message: data.error ?? '試合情報を確認できませんでした。' });
		return data;
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw new ApiError({ id: '997d197f-331e-4779-9ea3-06e880b40d62', code: 'BUBBLE_UNAVAILABLE', message: 'ゲームサーバーへ接続できません。しばらくしてから再接続してください。' });
	}
}

export function validServiceUrl(value: string) {
	const url = new URL(value);
	if (url.username || url.password || url.hash || url.search) throw new Error('認証情報やクエリを含むURLは使えません。');
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
		throw new Error('HTTPSのURLを指定してください。ローカル環境ではHTTPも使えます。');
	}
	return url.href.replace(/\/$/, '');
}
