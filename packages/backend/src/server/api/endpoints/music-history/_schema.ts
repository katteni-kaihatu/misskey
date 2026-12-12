/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { MusicHistoryError } from '@/core/MusicHistoryService.js';
import { ApiError } from '@/server/api/error.js';
import { meta as playback } from '../users/now-playing.js';

export const errors = {
	notFound: { message: 'No such listening entry.', code: 'NO_SUCH_MUSIC_HISTORY_ENTRY', id: '11d70bb8-d6ec-4194-9b90-88bc5be8cf25' },
	noLastFm: { message: 'Configure a Last.fm username first.', code: 'LASTFM_NOT_CONFIGURED', id: '1c7b59be-58c7-4c2a-8c96-b27f404601f3' },
	invalidReaction: { message: 'This reaction is unavailable.', code: 'INVALID_REACTION', id: '542af4fe-00fc-4503-aef3-ed880d61f4f5' },
} as const;
export const settingsSchema = {
	type: 'object', optional: false, nullable: false,
	properties: {
		visibility: { type: 'string', enum: ['off', 'public', 'followers'], optional: false, nullable: false },
		lastFmConfigured: { type: 'boolean', optional: false, nullable: false },
	},
} as const;
export const entrySchema = {
	type: 'object', optional: false, nullable: false,
	properties: {
		id: { type: 'string', format: 'id', optional: false, nullable: false },
		playedAt: { type: 'string', format: 'date-time', optional: false, nullable: false },
		user: { type: 'object', ref: 'UserLite', optional: false, nullable: false },
		track: { ...playback.res.items.properties.track, nullable: false },
		visibility: { type: 'string', enum: ['public', 'followers'], optional: false, nullable: false },
		reactions: { type: 'object', optional: false, nullable: false, additionalProperties: { type: 'integer' } },
		myReaction: { type: 'string', optional: false, nullable: true },
	},
} as const;
export async function guard<T>(operation: () => Promise<T>): Promise<T> {
	try { return await operation(); } catch (error) {
		if (error instanceof MusicHistoryError) throw new ApiError(errors[error.reason]);
		throw error;
	}
}
