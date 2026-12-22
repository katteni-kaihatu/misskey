/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { MiAccessToken } from '@/models/AccessToken.js';
import { type NotePlacementService, PlacementError } from '@/core/NotePlacementService.js';
import type { GridspacePublicNoteService } from './GridspacePublicNoteService.js';
import type { GridspaceLinkService } from './GridspaceLinkService.js';
import type { Config } from '@/config.js';
import type { MiLocalUser } from '@/models/User.js';
import type { GridspacePrivateService } from './GridspacePrivateService.js';
import type { GridspaceNoteService } from './GridspaceNoteService.js';
import type { ApNoteService } from '@/core/activitypub/models/ApNoteService.js';
import type { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import type { UtilityService } from '@/core/UtilityService.js';
import type { GetterService } from '@/server/api/GetterService.js';
import RenoteTarget from '@/server/api/endpoints/gridspace/renote-target.js';

function fixture() {
	const reader = mockDeep<GridspacePrivateService>();
	const notes = mockDeep<GridspaceNoteService>();
	const ap = mockDeep<ApNoteService>(); const packer = mockDeep<NoteEntityService>();
	const getter = mockDeep<GetterService>(); const utility = mockDeep<UtilityService>();
	const source = { id: 'old', uri: 'https://r.example/notes/old', origin: 'https://r.example', visibility: 'public', localOnly: true, channelId: null };
	reader.notes.mockImplementation(async () => ({ notes: [source] }) as never);
	notes.historyNote.mockResolvedValue({ id: 'native', visibility: 'public', channelId: null, localOnly: true } as never);
	packer.pack.mockResolvedValue({ id: 'native', visibility: 'public', localOnly: true } as never);
	utility.isFederationAllowedUri.mockReturnValue(true);
	const publicNotes = mockDeep<GridspacePublicNoteService>(), placements = mockDeep<NotePlacementService>();
	const config = { url: 'https://g.example', gridspace: { enabled: true, peerUrl: source.origin, channelRole: 'client' } } as Config;
	const endpoint = new RenoteTarget(reader, notes, ap, packer, getter, utility, config, mockDeep<GridspaceLinkService>(), publicNotes, placements);
	return { source, reader, notes, ap, packer, getter, utility, endpoint, publicNotes, placements, call: () => endpoint.exec({ noteId: 'old' }, { id: 'viewer' } as MiLocalUser, null) };
}

describe('app renote target', () => {
	const viewer = { id: 'viewer' } as MiLocalUser;
	const token = { permission: ['read:gridspace-private', 'write:notes'] } as MiAccessToken;
	const input = { noteId: 'old', channelId: 'channel' };
	const rejected = { code: 'GRIDSPACE_RENOTE_UNAVAILABLE' };

	function placed(local = false) {
		const f = fixture();
		const uri = local ? 'https://g.example/notes/native' : f.source.uri;
		const placement = { origin: f.source.origin, canonicalUri: uri, channelId: 'channel', state: 'active', allowRenoteToExternal: true };
		Object.assign(f.source, { uri, channelPlacements: [placement] }, local ? {} : { multiNoteKind: 'root', includeDefault: true });
		const row = { id: 'native', visibility: 'public', localOnly: true, channelId: null, ...(local ?
			{ uri: null, userHost: null, multiNoteKind: 'root', includeDefault: true } : { uri, userHost: 'r.example' }) };
		f.ap.fetchNote.mockResolvedValue(row as never);
		f.placements.authorizeRenote.mockResolvedValue(row as never);
		f.publicNotes.resolve.mockResolvedValue({ publicUrl: uri, note: null });
		return { ...f, row, placement, app: () => f.endpoint.exec(input, viewer, token) };
	}

	test.each([true, false])('returns only the existing local ID and rechecks the originating channel (mirror=%s)', async local => {
		const f = placed(local);
		if (local) f.source.uri += '/activity';
		else f.source.visibility = 'home';
		expect(await f.app()).toMatchObject({ id: 'native', localOnly: true });
		expect(f.reader.notes).toHaveBeenCalledTimes(2);
		expect(f.reader.notes).toHaveBeenCalledWith(viewer, { mode: 'show', ...input }, 1);
		expect(f.publicNotes.resolve).toHaveBeenCalledWith({ noteId: local ? 'native' : 'old' }, local);
		expect(f.placements.authorizeRenote).toHaveBeenCalledWith('viewer', 'native');
		expect(f.ap.resolveNote).not.toHaveBeenCalled();
		expect(f.notes.historyNote).not.toHaveBeenCalled();
	});
	test('cannot fall back to web import or drop the private scope', async () => {
		const f = placed();
		await expect(f.endpoint.exec({ noteId: 'old' }, viewer, token)).rejects.toMatchObject(rejected);
		await expect(f.endpoint.exec(input, viewer, { permission: ['write:notes'] } as MiAccessToken)).rejects.toMatchObject(rejected);
		expect(f.reader.notes).not.toHaveBeenCalled();
	});
	test.each([{ id: 'wrong' }, { origin: 'https://g.example' }, { uri: 'https://other.example/notes/old' },
		{ uri: 'https://r.example/notes/other' }, { channelId: 'channel' }, { multiNoteKind: undefined }, { includeDefault: false }, { multiNoteKind: 'conversation-reply' },
		{ conversationUri: 'https://r.example/notes/old' }, { visibility: 'followers' }, { channelPlacements: [] }])('denies wrong provenance or audience %j', async patch => {
		const f = placed(); Object.assign(f.source, patch); f.placement.canonicalUri = f.source.uri;
		await expect(f.app()).rejects.toMatchObject(rejected);
		expect(f.ap.fetchNote).not.toHaveBeenCalled();
	});
	test.each([{ origin: 'https://g.example' }, { canonicalUri: 'https://r.example/notes/different' }, { channelId: 'other' },
		{ state: 'removed' }, { allowRenoteToExternal: false }, { isArchived: true }])('rejects a revoked or swapped placement after packing %j', async patch => {
		const f = placed();
		f.reader.notes.mockResolvedValueOnce({ notes: [f.source] } as never)
			.mockResolvedValueOnce({ notes: [{ ...f.source, channelPlacements: [{ ...f.placement, ...patch }] }] } as never);
		await expect(f.app()).rejects.toMatchObject(rejected);
		expect(f.packer.pack).toHaveBeenCalledOnce();
	});
	test('rejects unshareable, missing, blocked, hidden and relaxed copies', async () => {
		const f = placed();
		f.publicNotes.resolve.mockResolvedValueOnce({ publicUrl: 'other', note: null });
		await expect(f.app()).rejects.toMatchObject(rejected);
		f.ap.fetchNote.mockResolvedValueOnce(null);
		await expect(f.app()).rejects.toMatchObject(rejected);
		f.placements.authorizeRenote.mockRejectedValueOnce(new PlacementError('renote-source-unavailable'));
		await expect(f.app()).rejects.toMatchObject(rejected);
		for (const change of [{ userHost: 'other.example' }, { uri: null }, { localOnly: false }, { includeDefault: false }, { visibility: 'specified' }]) {
			f.placements.authorizeRenote.mockResolvedValueOnce({ ...f.row, ...change } as never);
			await expect(f.app()).rejects.toMatchObject(rejected);
		}
		expect(f.packer.pack).not.toHaveBeenCalled();
		for (const change of [{ isHidden: true }, { localOnly: false }]) {
			f.packer.pack.mockResolvedValueOnce({ ...f.row, ...change } as never);
			await expect(f.app()).rejects.toMatchObject(rejected);
		}
	});
});

describe('linked collection renote targets', () => {
	test('uses a freshly authorized native ID and preserves local-only', async () => {
		const f = fixture(); expect(await f.call()).toMatchObject({ id: 'native', localOnly: true });
		expect(f.notes.historyNote).toHaveBeenCalledWith('old', expect.any(Object));
		expect(f.ap.resolveNote).not.toHaveBeenCalled(); expect(f.reader.notes).toHaveBeenCalledTimes(2);
	});
	test('never imports a followers-only or channel note', async () => {
		for (const patch of [{ visibility: 'followers' }, { channelId: 'channel' }, { visibility: 'specified' }]) {
			const f = fixture(); Object.assign(f.source, patch);
			await expect(f.call()).rejects.toMatchObject({ code: 'GRIDSPACE_RENOTE_UNAVAILABLE' });
			expect(f.notes.historyNote).not.toHaveBeenCalled(); expect(f.ap.resolveNote).not.toHaveBeenCalled();
		}
	});
	test('rejects a source made unavailable by historical restrictions or deletion', async () => {
		const f = fixture(); f.notes.historyNote.mockResolvedValue(null);
		await expect(f.call()).rejects.toMatchObject({ code: 'GRIDSPACE_RENOTE_UNAVAILABLE' }); expect(f.packer.pack).not.toHaveBeenCalled();
	});
	test('fetches third-party originals through ActivityPub without accepting private or local-only copies', async () => {
		const f = fixture(); Object.assign(f.source, { uri: 'https://external.example/n/1', localOnly: false });
		f.ap.resolveNote.mockResolvedValue({ id: 'external', channelId: null, visibility: 'home' } as never);
		await f.call(); expect(f.ap.resolveNote).toHaveBeenCalledWith('https://external.example/n/1');
		f.source.localOnly = true;
		await expect(f.call()).rejects.toMatchObject({ code: 'GRIDSPACE_RENOTE_UNAVAILABLE' });
		f.source.localOnly = false; f.ap.resolveNote.mockResolvedValue({ id: 'external', channelId: null, visibility: 'followers' } as never);
		await expect(f.call()).rejects.toMatchObject({ code: 'GRIDSPACE_RENOTE_UNAVAILABLE' });
	});
	test('rejects blocks and revocation before returning a target', async () => {
		const f = fixture(); f.packer.pack.mockResolvedValue({ isHidden: true } as never);
		await expect(f.call()).rejects.toMatchObject({ code: 'GRIDSPACE_RENOTE_UNAVAILABLE' });
		f.packer.pack.mockResolvedValue({ id: 'native' } as never);
		f.reader.notes.mockResolvedValueOnce({ notes: [f.source] } as never).mockResolvedValueOnce({ notes: [] } as never);
		await expect(f.call()).rejects.toMatchObject({ code: 'GRIDSPACE_RENOTE_UNAVAILABLE' });
	});
	test('rejects a note downgraded to followers-only by current author policy', async () => {
		const f = fixture(); f.packer.pack.mockResolvedValue({ id: 'native', visibility: 'followers', isHidden: false } as never);
		await expect(f.call()).rejects.toMatchObject({ code: 'GRIDSPACE_RENOTE_UNAVAILABLE' });
	});
});
