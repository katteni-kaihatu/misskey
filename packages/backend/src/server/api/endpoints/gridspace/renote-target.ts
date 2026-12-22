/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { Config } from '@/config.js';
import { DI } from '@/di-symbols.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiLocalUser } from '@/models/User.js';
import { NotePlacementService, PlacementError } from '@/core/NotePlacementService.js';
import { GridspacePublicNoteService } from '@/core/gridspace/GridspacePublicNoteService.js';
import { originNoteId } from '@/core/gridspace/conversation-protocol.js';
import { GridspaceLinkError, GridspaceLinkService } from '@/core/gridspace/GridspaceLinkService.js';
import { GridspacePrivateService } from '@/core/gridspace/GridspacePrivateService.js';
import { GridspaceNoteService } from '@/core/gridspace/GridspaceNoteService.js';
import { ApNoteService } from '@/core/activitypub/models/ApNoteService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { GetterService } from '@/server/api/GetterService.js';
import { canShareGridspaceNote, gridspaceNoteId, canonicalGridspaceNoteUri } from '@/core/gridspace/note-protocol.js';

export const meta = {
	tags: ['notes'], requireCredential: true, kind: 'write:notes', prohibitMoved: true,
	description: 'Apps also require read:gridspace-private and channelId. Only existing local copies of shareable notes with an active placement are returned.',
	limit: { duration: 60000, max: 30 },
	errors: { unavailable: { message: 'This linked note cannot be renoted.', code: 'GRIDSPACE_RENOTE_UNAVAILABLE', id: 'f158f030-b88f-4eb6-b07e-96b1ae6f62c3' } },
	res: { type: 'object', optional: false, nullable: false, ref: 'Note' },
} as const;
const id = { type: 'string', pattern: '^[a-zA-Z0-9]{1,32}$' } as const;
export const paramDef = { type: 'object', properties: { noteId: id, channelId: id }, required: ['noteId'] } as const;

/** Resolve a delegated row to a real local Note before using normal Renote UI/APIs. */
@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private reader: GridspacePrivateService, private notes: GridspaceNoteService,
		private apNotes: ApNoteService, private packer: NoteEntityService, private getter: GetterService, private utility: UtilityService,
		@Inject(DI.config) private config: Config,
		private links: GridspaceLinkService, private publicNotes: GridspacePublicNoteService, private placements: NotePlacementService,
	) {
		super(meta, paramDef, async (ps, me, token) => {
			try {
				this.links.assertPrivateCaller(token);
				if (token && (!ps.channelId || !token.permission.includes('read:gridspace-private'))) throw new GridspaceLinkError('AUTHORIZATION_REVOKED');
				if (ps.channelId) return await this.placedNote(me, ps.noteId, ps.channelId);
				const page = await this.reader.notes(me, { mode: 'show', noteId: ps.noteId }, 1);
				const source = page.notes[0];
				if (!source || source.channelId || !['public', 'home'].includes(source.visibility)) throw new GridspaceLinkError('ACTION_REJECTED');
				const peerOrigin = new URL(source.origin).origin;
				const uri = canonicalGridspaceNoteUri(source.uri, peerOrigin);
				let target;
				if (uri.startsWith(peerOrigin + '/notes/') && gridspaceNoteId(uri.slice((peerOrigin + '/notes/').length))) {
					// The signed reader independently checks the author's current historical
					// restrictions. A delegated read grant alone never makes a note public.
					target = await this.notes.historyNote(uri.slice((peerOrigin + '/notes/').length), { remaining: 20, deadline: Date.now() + 10000 });
				} else if (uri.startsWith(this.config.url + '/notes/') && gridspaceNoteId(uri.slice((this.config.url + '/notes/').length))) {
					target = await this.getter.getNote(uri.slice((this.config.url + '/notes/').length));
				} else {
					// Third-party originals keep their normal ActivityPub identity and fetch path.
					if (source.localOnly || !this.utility.isFederationAllowedUri(uri)) throw new GridspaceLinkError('ACTION_REJECTED');
					target = await this.apNotes.resolveNote(uri);
				}
				if (!target || target.channelId || !['public', 'home'].includes(target.visibility) || (source.localOnly && !target.localOnly)) throw new GridspaceLinkError('ACTION_REJECTED');
				const packed = await this.packer.pack(target, me, { detail: true });
				if (packed.isHidden || !['public', 'home'].includes(packed.visibility)) throw new GridspaceLinkError('ACTION_REJECTED');
				// Reading/importing may involve network I/O; recheck the grant before responding.
				if (!(await this.reader.notes(me, { mode: 'show', noteId: ps.noteId }, 1)).notes.some(note => note.uri === source.uri && !note.channelId && ['public', 'home'].includes(note.visibility))) throw new GridspaceLinkError('AUTHORIZATION_REVOKED');
				return packed;
			} catch (error) {
				if (error instanceof PlacementError) throw new ApiError(meta.errors.unavailable);
				if (error instanceof GridspaceLinkError) throw new ApiError(meta.errors.unavailable, { reason: error.code });
				throw error;
			}
		});
	}

	private async placedNote(viewer: MiLocalUser, noteId: string, channelId: string) {
		const peer = this.config.gridspace;
		if (!peer?.enabled || peer.channelRole !== 'client') throw new GridspaceLinkError('UNAVAILABLE');
		const origin = new URL(peer.peerUrl).origin;
		const read = async () => {
			const source = (await this.reader.notes(viewer, { mode: 'show', noteId, channelId }, 1)).notes[0];
			if (!source || source.id !== noteId || source.origin !== origin || source.channelId || source.channel || source.conversationUri ||
				source.includeDefault === false || (source.multiNoteKind && (source.multiNoteKind !== 'root' || source.includeDefault !== true)) ||
				!['public', 'home'].includes(source.visibility)) throw new GridspaceLinkError('ACTION_REJECTED');
			const uri = canonicalGridspaceNoteUri(source.uri, this.config.url);
			if (uri === `${origin}/notes/${noteId}` && (source.multiNoteKind !== 'root' || source.includeDefault !== true)) throw new GridspaceLinkError('ACTION_REJECTED');
			if (!source.channelPlacements?.some(p => p.origin === origin && p.channelId === channelId && p.canonicalUri === uri &&
				p.state === 'active' && !p.isArchived && p.allowRenoteToExternal === true)) throw new GridspaceLinkError('AUTHORIZATION_REVOKED');
			return { uri, visibility: source.visibility, localOnly: source.localOnly };
		};
		const source = await read();
		// A mirror's peer ID is not its original ID. Resolve only canonical identities in this pair.
		const localId = originNoteId(source.uri, this.config.url);
		if (!localId && source.uri !== `${origin}/notes/${noteId}`) throw new GridspaceLinkError('ACTION_REJECTED');
		// A private grant does not establish exportability. Check the original's visitor policy separately.
		const proof = await this.publicNotes.resolve({ noteId: localId ?? noteId }, localId != null);
		if (proof.publicUrl !== source.uri) throw new GridspaceLinkError('ACTION_REJECTED');
		// fetchNote is a database lookup. Never import a note on behalf of an app.
		const candidate = await this.apNotes.fetchNote(source.uri);
		const target = candidate && await this.placements.authorizeRenote(viewer.id, candidate.id);
		if (!target || target.channelId || !canShareGridspaceNote(target) || (source.localOnly && !target.localOnly) ||
			(localId ? target.id !== localId || target.uri || target.userHost || target.multiNoteKind !== 'root' || target.includeDefault !== true :
				target.userHost !== new URL(origin).host || !target.uri || canonicalGridspaceNoteUri(target.uri, origin) !== source.uri)) throw new GridspaceLinkError('ACTION_REJECTED');
		const packed = await this.packer.pack(target, viewer, { detail: true });
		if (packed.id !== target.id || packed.isHidden || packed.channelId || !['public', 'home'].includes(packed.visibility) ||
			(target.localOnly && !packed.localOnly)) throw new GridspaceLinkError('ACTION_REJECTED');
		const latest = await read();
		if (latest.uri !== source.uri || latest.visibility !== source.visibility || latest.localOnly !== source.localOnly) throw new GridspaceLinkError('AUTHORIZATION_REVOKED');
		return packed;
	}
}
