/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { Inject, Injectable } from '@nestjs/common';
import { DropAndFusionGame } from 'misskey-bubble-game';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { MetaService } from '@/core/MetaService.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { bubbleWorkerCommand } from '@/core/bubble-challenge/proxy.js';
import { challengeGameModes, challengeResponseSchema, defaultChallengeSettings } from '@/core/bubble-challenge/contracts.js';

export const meta = {
	tags: ['games'], requireCredential: true, secure: true,
	limit: { duration: 1000, max: 20 },
	errors: {
		outdatedClient: { id: 'f40a83b8-fae8-45d5-b0c6-4e477f8939a7', code: 'BUBBLE_CLIENT_OUTDATED', message: '画面を再読み込みしてから参加してください。' },
	},
	res: challengeResponseSchema,
} as const;

export const paramDef = {
	type: 'object', properties: {
		action: { type: 'string', enum: ['config', 'create', 'poll', 'resume', 'sync', 'input', 'finish', 'pay', 'authorize', 'cancel'] },
		additionalAmount: { type: 'integer', minimum: 1, maximum: 1000000 },
		authorizationId: { type: 'string', pattern: '^[0-9a-f-]{36}$' },
		id: { type: 'string', pattern: '^[0-9a-f-]{36}$' },
		stake: { type: 'integer', minimum: 1, maximum: 10000 },
		gameMode: { type: 'string', enum: challengeGameModes, default: 'normal' },
		gameVersion: { type: 'integer', minimum: 3, maximum: DropAndFusionGame.LATEST_GAME_VERSION },
		sequence: { type: 'integer', minimum: 1, maximum: 100000 },
		operation: { type: 'string', enum: ['drop', 'hold'] },
		x: { type: 'number', minimum: 0, maximum: 450 },
		frame: { type: 'integer', minimum: 0, maximum: 100000000 },
		inputs: { type: 'array', maxItems: 256, items: { type: 'object', properties: {
			frame: { type: 'integer', minimum: 0, maximum: 100000000 },
			sequence: { type: 'integer', minimum: 1, maximum: 1000000 },
			operation: { type: 'string', enum: ['drop', 'hold', 'surrender'] },
			x: { type: 'number', minimum: -1000, maximum: 1450 },
		}, required: ['frame', 'sequence', 'operation', 'x'] } },
	}, required: ['action'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(@Inject(DI.config) config: Config, metaService: MetaService) {
		super(meta, paramDef, async (ps, me) => {
			let authId: string | undefined;
			if (ps.action === 'create') {
				if (ps.gameVersion !== DropAndFusionGame.LATEST_GAME_VERSION) throw new ApiError(meta.errors.outdatedClient);
				const stored = await metaService.fetch();
				const settings = { ...defaultChallengeSettings, ...stored.bubbleGameSettings };
				if (!settings.enabled || !stored.bubbleGameApiKey) throw new ApiError({ id: '0a4e1210-9483-4209-bb6b-588129749c18', code: 'BUBBLE_DISABLED', message: 'チャレンジは現在受け付けていません。' });
				const query = new URLSearchParams({ misskeyId: me.id, misskeyHost: config.url });
				const response = await fetch(`${settings.authUrl}/api/user/search?${query}`, { signal: AbortSignal.timeout(10000) });
				const identity = await response.json() as { success: boolean; data?: { id?: string } };
				if (!response.ok || !identity.success || !identity.data?.id) throw new ApiError({ id: '732417fe-76ef-4a4a-88d9-57564a611091', code: 'BUBBLE_LINK_REQUIRED', message: 'KokoAuthでぐりすぺのアカウントを連携してください。' });
				authId = identity.data.id;
			}
			// game は常にここで決める。リクエストに混ぜられた値で別のゲームの処理へ入らせない。
				return await bubbleWorkerCommand({ ...ps, game: 'bubble', userId: me.id, authId });
		});
	}
}
