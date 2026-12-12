/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { NowPlayingReactionService, NowPlayingReactionError } from '@/core/NowPlayingReactionService.js';
import { MusicHistoryError } from '@/core/MusicHistoryService.js';
import { errors as historyErrors } from '../../music-history/_schema.js';

export const reactionStateSchema = {
	type: 'object', optional: false, nullable: false,
	properties: {
		reactions: { type: 'object', optional: false, nullable: false, additionalProperties: { type: 'integer' } },
		myReaction: { type: 'string', optional: false, nullable: true },
	},
} as const;
export const meta = {
	tags: ['users'], description: 'React to a currently shared local playback without recording listening history.',
	requireCredential: true, kind: 'write:reactions', prohibitMoved: true,
	limit: { duration: 60_000, max: 30 },
	errors: {
		changed: { message: 'This playback has ended or is no longer visible.', code: 'NOW_PLAYING_CHANGED', id: 'd392be8c-3729-4457-a51d-7f082b00a720' },
		invalidReaction: historyErrors.invalidReaction,
	},
	res: reactionStateSchema,
} as const;
export const paramDef = {
	type: 'object',
	properties: {
		userId: { type: 'string', format: 'misskey:id' },
		listeningId: { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' },
		reaction: { type: 'string', nullable: true, minLength: 1, maxLength: 128 },
	}, required: ['userId', 'listeningId', 'reaction'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private reactions: NowPlayingReactionService) {
		super(meta, paramDef, async (ps, me) => {
			try { return await this.reactions.react(ps.userId, ps.listeningId, me, ps.reaction); } catch (error) {
				if (error instanceof NowPlayingReactionError) throw new ApiError(meta.errors.changed);
				if (error instanceof MusicHistoryError && error.reason === 'invalidReaction') throw new ApiError(meta.errors.invalidReaction);
				throw error;
			}
		});
	}
}
