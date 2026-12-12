/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { MetaService } from '@/core/MetaService.js';
import { challengeSettingsParamDef, challengeSettingsSchema, defaultChallengeSettings } from '@/core/bubble-challenge/contracts.js';
import { bubbleWorkerCommand, validServiceUrl } from '@/core/bubble-challenge/proxy.js';

export const meta = {
	tags: ['admin'], requireCredential: true, requireAdmin: true, kind: 'write:admin:meta',
	res: { type: 'object', optional: false, nullable: false, properties: {
		settings: challengeSettingsSchema,
		apiKeyConfigured: { type: 'boolean', optional: false },
		connection: { type: 'string', optional: false, nullable: true },
	} },
} as const;

export const paramDef = {
	type: 'object', properties: {
		action: { type: 'string', enum: ['get', 'save', 'test'] },
		settings: challengeSettingsParamDef,
		apiKey: { type: 'string', minLength: 32, maxLength: 256, pattern: '^[A-Za-z0-9_-]+$' },
		clearApiKey: { type: 'boolean' },
	}, required: ['action'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(metaService: MetaService) {
		super(meta, paramDef, async (ps, me) => {
			let stored = await metaService.fetch();
			let settings = { ...defaultChallengeSettings, ...stored.bubbleGameSettings };
			if (ps.action === 'save') {
				if (!ps.settings) throw new ApiError({ id: 'c1563bd2-a22c-488c-ac9c-3091f726d730', code: 'BUBBLE_INVALID_CONFIG', message: '設定を指定してください。' });
				try {
					if (ps.clearApiKey && ps.apiKey) throw new Error('APIキーの更新と削除は同時に指定できません。');
					settings = { ...settings, ...ps.settings, bankApiUrl: validServiceUrl(ps.settings.bankApiUrl), bankPageUrl: validServiceUrl(ps.settings.bankPageUrl), authUrl: validServiceUrl(ps.settings.authUrl) };
					if (settings.bankApiUrl !== (stored.bubbleGameSettings.bankApiUrl ?? defaultChallengeSettings.bankApiUrl) && !ps.apiKey && !ps.clearApiKey) throw new Error('銀行の接続先を変えるときは、新しいAPIキーも指定してください。');
					if (new Set(settings.flightTiers.map(tier => tier.stake)).size !== settings.flightTiers.length) throw new Error('ぞうフライトの参加額が重複しています。');
					if (settings.flightTiers.some(tier => Math.floor(tier.stake * tier.percent / 100) < 1)) throw new Error('ぞうフライトの1個あたりの報酬が1🐘未満になる参加額があります。');
					if ((settings.enabled || settings.flightEnabled) && !(ps.apiKey || (!ps.clearApiKey && stored.bubbleGameApiKey))) throw new Error('銀行のAPIキーを設定してください。');
				} catch (error) {
					throw new ApiError({ id: 'afcb21f1-5ccc-4a39-9bfa-b039ef9e21aa', code: 'BUBBLE_INVALID_CONFIG', message: error instanceof Error ? error.message : '設定が正しくありません。' });
				}
				stored = await metaService.update({ bubbleGameSettings: settings, ...(ps.clearApiKey ? { bubbleGameApiKey: null } : ps.apiKey ? { bubbleGameApiKey: ps.apiKey } : {}) });
			}
			let connection: string | null = null;
			if (ps.action === 'test') {
				if (!stored.bubbleGameApiKey) throw new ApiError({ id: 'c056b57f-1007-4319-910f-41151289790e', code: 'BUBBLE_KEY_REQUIRED', message: 'APIキーを保存してください。' });
				const response = await fetch(`${settings.bankApiUrl}/game-payments/application`, { headers: { Authorization: `Bearer ${stored.bubbleGameApiKey}` }, signal: AbortSignal.timeout(10000) });
				if (!response.ok) throw new ApiError({ id: 'fdd23cf1-ffae-4cc4-948f-4b594c86cfab', code: 'BUBBLE_BANK_UNAVAILABLE', message: '銀行の接続先とAPIキーを確認してください。' });
				const application = await response.json() as { name: string; maxStake: number; maxReward: number; maxBonusPercent?: number };
				if ((settings.enabled && ((application.maxBonusPercent ?? 0) < 1 || settings.stakes.some(stake => stake > application.maxStake || stake * settings.rewardMultiplier > application.maxReward)))
					|| (settings.flightEnabled && settings.flightTiers.some(tier => tier.stake > application.maxStake || tier.stake * settings.flightRewardMultiplier > application.maxReward))) throw new ApiError({ id: '7070aec9-0534-4e16-b6b7-29515b412b5d', code: 'BUBBLE_BANK_LIMIT', message: '銀行側の参加費・報酬・🐘ボーナス設定を確認してください。' });
				await bubbleWorkerCommand({ action: 'config', userId: me.id });
				connection = application.name;
			}
			return { settings, apiKeyConfigured: !!stored.bubbleGameApiKey, connection };
		});
	}
}
