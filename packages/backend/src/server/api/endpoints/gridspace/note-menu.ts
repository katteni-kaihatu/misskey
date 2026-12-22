/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { GridspaceNoteMenuService } from '@/core/gridspace/GridspaceNoteMenuService.js';
import { GridspaceLinkError, GridspaceLinkService } from '@/core/gridspace/GridspaceLinkService.js';
import { noteMenuProperties, noteMenuResultSchema, type NoteMenuOptions } from '@/core/gridspace/note-menu-protocol.js';

export const meta = {
	tags: ['account'], requireCredential: true, kind: 'write:gridspace-actions', prohibitMoved: true,
	description: 'Apps require read:gridspace-private, read:account, channelId and expectedActorUri from private-action prepare. Favorites require write:favorites, thread and clip changes write:account, and reports write:report-abuse. Apps cannot pin, delete or create public clips.',
	limit: { duration: 60000, max: 60 },
	errors: { unavailable: { message: 'Linked account operation is unavailable.', code: 'GRIDSPACE_ACTION_UNAVAILABLE', id: '08645267-9b52-4683-b27b-91a42cd187e6' } },
	res: noteMenuResultSchema,
} as const;
export const paramDef = { type: 'object', properties: noteMenuProperties, required: ['noteId'] } as const;

// Every response includes notes/state, even when the requested action is a write.
function allowAppMenu(ps: NoteMenuOptions, permissions: readonly string[]): boolean {
	if (!permissions.includes('read:gridspace-private') || !permissions.includes('read:account') ||
		!ps.channelId || !ps.expectedActorUri || 'conversationUri' in ps || ps.isPublic === true) return false;
	switch (ps.action) {
		case 'state': case 'clips': return true;
		case 'translate': return !!ps.targetLang;
		case 'favorite': case 'unfavorite': return permissions.includes('write:favorites');
		case 'mute-thread': case 'unmute-thread': return permissions.includes('write:account');
		case 'report': return !!ps.comment?.trim() && permissions.includes('write:report-abuse');
		case 'clip-add': case 'clip-remove': return !!ps.clipId && permissions.includes('write:account');
		case 'clip-create': return !!ps.name?.trim() && permissions.includes('write:account');
		default: return false;
	}
}

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private actions: GridspaceNoteMenuService, links: GridspaceLinkService) {
		super(meta, paramDef, async (ps, me, token) => {
			try {
				links.assertPrivateCaller(token);
				if (token && !allowAppMenu(ps, token.permission)) throw new GridspaceLinkError('AUTHORIZATION_REVOKED');
				return await this.actions.menu(me, ps, token != null);
			} catch (error) {
				if (error instanceof GridspaceLinkError) throw new ApiError(meta.errors.unavailable, { reason: error.code });
				throw error;
			}
		});
	}
}
