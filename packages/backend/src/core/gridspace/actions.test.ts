/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { writeFile } from 'node:fs/promises';
import { describe, expect, test, vi } from 'vitest';
import { createTemp } from '@/misc/create-temp.js';
import PrivateUpload from '@/server/api/endpoints/gridspace/private-upload.js';
import ChannelPost from '@/server/api/endpoints/gridspace/channel-post.js';
import PrivateReply from '@/server/api/endpoints/gridspace/private-reply.js';
import ChannelDelete from '@/server/api/endpoints/gridspace/channel-delete.js';
import type { GridspaceChannelService } from './GridspaceChannelService.js';
import { GridspaceReplyService } from './GridspaceReplyService.js';
import type { NoteCreateService } from '@/core/NoteCreateService.js';
import { mockDeep } from 'vitest-mock-extended';
import type { DataSource } from 'typeorm';
import type { Config } from '@/config.js';
import type { MiLocalUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiGridspaceLink } from '@/models/Gridspace.js';
import type { ReactionService } from '@/core/ReactionService.js';
import type { ExtendedReactionService } from '@/core/ExtendedReactionService.js';
import type { PollService } from '@/core/PollService.js';
import type { DriveService } from '@/core/DriveService.js';
import type { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import type { UserEntityService } from '@/core/entities/UserEntityService.js';
import { GridspaceActionService } from './GridspaceActionService.js';
import { GridspaceLinkService } from './GridspaceLinkService.js';
import { GridspacePrivateService } from './GridspacePrivateService.js';
import type { GridspaceReactionService } from './GridspaceReactionService.js';
import type { GridspacePlacementActionService } from './GridspacePlacementActionService.js';
import type { GridspaceChannelAuthService } from './GridspaceChannelAuthService.js';
import type { ActionOptions } from './action-protocol.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import type { MiAccessToken } from '@/models/AccessToken.js';
import { GRIDSPACE_CLIENT_PATH, GRIDSPACE_PRIVATE_CLIENT_PATH } from './link-crypto.js';
import PrivateAction, { meta } from '@/server/api/endpoints/gridspace/private-action.js';

describe('private action app access', () => {
	const user = { id: 'viewer' } as MiLocalUser;
	const token = { permission: ['read:gridspace-private', 'write:gridspace-actions'] } as MiAccessToken;
	const target = { noteId: 'note', channelId: 'channel' };

	test('accepts scoped prepare and actor-bound reaction writes, keeping web votes available', async () => {
		const actions = mockDeep<GridspaceActionService>();
		const links = mockDeep<GridspaceLinkService>();
		const endpoint = new PrivateAction(actions, links);
		expect(meta.kind).toBe('write:gridspace-actions');
		await endpoint.exec({ ...target }, user, token);
		expect(links.assertPrivateCaller).toHaveBeenCalledWith(token);
		await endpoint.exec({ ...target, action: 'add-reaction', reaction: '👍', expectedActorUri: 'https://example.com/users/a' }, user, token);
		await endpoint.exec({ ...target, action: 'vote', choice: 1 }, user, null);
		expect(actions.action).toHaveBeenCalledTimes(3);
	});

	test.each([GRIDSPACE_CLIENT_PATH, GRIDSPACE_PRIVATE_CLIENT_PATH])('rejects peer credentials on the app endpoint (%s)', async path => {
		const actions = mockDeep<GridspaceActionService>();
		const links = Object.assign(Object.create(GridspaceLinkService.prototype), { peer: { peerOrigin: 'https://r.example' } });
		const endpoint = new PrivateAction(actions, links);
		const request = { ...target, action: 'remove-reaction', reaction: '👍', expectedActorUri: 'https://r.example/users/old' };
		await expect(endpoint.exec(request, user, { ...token, name: 'https://r.example' + path } as MiAccessToken))
			.rejects.toMatchObject({ info: { reason: 'AUTHORIZATION_REVOKED' } });
		expect(actions.action).not.toHaveBeenCalled();
	});

	test.each(['add-reaction', 'remove-reaction', 'react'] as const)('binds app %s to a prepared actor', async action => {
		const actions = mockDeep<GridspaceActionService>();
		const endpoint = new PrivateAction(actions, mockDeep<GridspaceLinkService>());
		const request = { ...target, action, reaction: '👍' };
		await expect(endpoint.exec(request, user, token)).rejects.toMatchObject({ info: { reason: 'AUTHORIZATION_REVOKED' } });
		expect(actions.action).not.toHaveBeenCalled();
		await endpoint.exec({ ...request, expectedActorUri: 'https://r.example/users/old' }, user, token);
		expect(actions.action).toHaveBeenCalledWith(user, expect.objectContaining({ action }), true);
	});

	test('votes need an extra grant, an explicit actor and a choice including zero', async () => {
		const actions = mockDeep<GridspaceActionService>();
		const endpoint = new PrivateAction(actions, mockDeep<GridspaceLinkService>());
		const request = { ...target, action: 'vote', choice: 0, expectedActorUri: 'https://r.example/users/old' };
		const voter = { permission: [...token.permission, 'write:votes'] } as MiAccessToken;
		await expect(endpoint.exec(request, user, token)).rejects.toBeDefined();
		await expect(endpoint.exec({ ...request, choice: undefined }, user, voter)).rejects.toBeDefined();
		await expect(endpoint.exec({ ...request, expectedActorUri: undefined }, user, voter)).rejects.toBeDefined();
		await expect(endpoint.exec({ ...request, action: 'reaction-list' }, user, voter)).rejects.toBeDefined();
		expect(actions.action).not.toHaveBeenCalled();
		await endpoint.exec(request, user, voter);
		expect(actions.action).toHaveBeenCalledWith(user, expect.objectContaining(request), true);
	});

	test('rejects unrelated app actions, ambiguous routes and missing grants before contacting a peer', async () => {
		const actions = mockDeep<GridspaceActionService>();
		const endpoint = new PrivateAction(actions, mockDeep<GridspaceLinkService>());
		for (const params of [{ noteId: 'note' }, { ...target, action: 'react', reaction: '👍' },
			{ ...target, conversationUri: 'https://example.com/notes/note' }, { ...target, action: 'vote', choice: 1 }]) {
			await expect(endpoint.exec(params, user, token)).rejects.toBeDefined();
		}
		await expect(endpoint.exec(target, user, { permission: ['write:gridspace-actions'] } as MiAccessToken)).rejects.toBeDefined();
		expect(actions.action).not.toHaveBeenCalled();
	});
});

function fixture() {
	const db = mockDeep<DataSource>();
	const links = mockDeep<GridspaceLinkService>();
	const reader = mockDeep<GridspacePrivateService>();
	const drive = mockDeep<DriveService>();
	const files = mockDeep<DriveFileEntityService>();
	const user = { id: 'old', host: null } as MiLocalUser;
	db.getRepository.mockReturnValue({ findOneBy: async () => user } as never);
	db.transaction.mockImplementation((async (callback: (manager: unknown) => unknown) => callback(db.manager)) as never);
	links.authorizePrivate.mockResolvedValue({ localUserId: user.id } as MiGridspaceLink);
	links.privateLink.mockResolvedValue({ id: 'link' } as MiGridspaceLink);
	links.json.mockResolvedValue({ note: { id: 'note' } });
	links.privateCredential.mockReturnValue({ accessToken: 'peer-secret', linkId: 'link' });
	links.hasActionScope.mockResolvedValue(true); links.hasReplyScope.mockResolvedValue(true);
	reader.readableSourceNote.mockResolvedValue({ id: 'note', channelId: null, userHost: null } as MiNote);
	reader.notes.mockResolvedValue({ notes: [{ id: 'note' }] } as never);
	reader.peerNotes.mockResolvedValue({ notes: [{ id: 'note' }] } as never);
	reader.filterChannelRenote.mockImplementation((...args) => GridspacePrivateService.prototype.filterChannelRenote.call(reader, ...args));
	files.validateFileName.mockReturnValue(true);
	const reactions = mockDeep<ReactionService>();
	reactions.withReactionLock.mockImplementation(async (_userId, _noteId, work) => work());
	const extended = mockDeep<ExtendedReactionService>();
	const paired = mockDeep<GridspaceReactionService>();
	paired.prepareMutation.mockImplementation(async (_user, note) => note);
	const channelAuth = mockDeep<GridspaceChannelAuthService>();
	const placementActions = mockDeep<GridspacePlacementActionService>();
	const service = new GridspaceActionService(db, { url: 'https://r.example', maxFileSize: 1024 } as Config, links, reader,
		reactions, mockDeep<PollService>(), drive, files, mockDeep<UserEntityService>(), extended, paired, channelAuth, placementActions);
	return { service, db, links, reader, drive, files, user, reactions, extended, channelAuth, placementActions };
}

describe('app channel posting', () => {
	const config = { url: 'https://g.example', gridspace: { enabled: true, channelRole: 'client', peerUrl: 'https://r.example' } } as Config;
	const origin = 'https://r.example';
	const expectedActorUri = config.url + '/users/old';
	const channel = { channelId: 'channel' };
	const conversation = { noteId: 'note', conversationUri: origin + '/notes/note' };
	const grant = (...permission: string[]) => ({ permission: ['read:gridspace-private', 'write:drive', ...permission] }) as MiAccessToken;
	const uploader = grant('write:gridspace-channel');
	const prepared = { account: { uri: expectedActorUri }, canAttach: true, canReply: true };

	function setup() {
		const f = fixture();
		Object.assign(f.service, { config });
		const check = vi.fn(async () => {});
		const route = { check, key: 'own', peerOrigin: origin, peerUserId: '' };
		f.channelAuth.destination.mockResolvedValue({ ...route, credential: { channelActorId: f.user.id } });
		f.placementActions.destination.mockResolvedValue({ ...route, credential: { placementActorId: f.user.id } });
		f.reader.notes.mockResolvedValue({ notes: [{ id: 'note', ...conversation, origin, multiNoteKind: 'root', includeDefault: false, localOnly: true }] } as never);
		const original = { id: 'original', url: 'https://g.example/files/original' } as MiDriveFile;
		f.drive.addFile.mockResolvedValue(original);
		f.files.getPublicUrl.mockReturnValue(original.url);
		const upload = new PrivateUpload(f.service, f.links);
		const send = async (params: object, token = uploader) => {
			const [path, cleanup] = await createTemp();
			try {
				await writeFile(path, 'test');
				return await upload.exec({ name: 'x.txt', expectedActorUri, ...params }, f.user, token, { path, name: 'x.txt' });
			} finally { cleanup(); }
		};
		return { ...f, original, check, send };
	}

	test.each([true, false])('preflights the same actor and forwards the returned peer file id to the posting endpoint (channel=%s)', async direct => {
		const f = setup();
		const token = direct ? uploader : grant('write:gridspace-reply');
		const params = direct ? channel : conversation;
		const identity = direct ? { channelActorId: f.user.id } : { placementActorId: f.user.id };
		f.links.json.mockResolvedValueOnce(prepared).mockResolvedValueOnce({ id: 'peerfile', name: 'x.txt' }).mockResolvedValueOnce({ ...prepared, createdNoteId: 'created' });
		const file = await f.send(params, token);
		expect(file).toEqual({ id: 'peerfile', name: 'x.txt' });
		expect(f.links.json).toHaveBeenNthCalledWith(1, '/gridspace/v1/private/reply', expect.objectContaining({ ...params, ...identity, action: 'prepare', expectedActorUri }));
		expect(f.links.json).toHaveBeenNthCalledWith(2, '/gridspace/v1/private/upload', expect.objectContaining({ ...params, ...identity, expectedActorUri, sourceFileUrl: f.original.url }));
		expect(f.check).toHaveBeenCalledTimes(3);
		const replies = new GridspaceReplyService(f.db, config, f.links, f.reader, mockDeep<NoteCreateService>(), mockDeep<UserEntityService>(), f.channelAuth, f.placementActions);
		const endpoint = direct ? new ChannelPost(replies, f.links) : new PrivateReply(replies, f.links);
		const body = { ...params, action: 'send', requestId: '00000000-0000-4000-8000-000000000123', fileIds: [file.id], expectedActorUri };
		expect(await endpoint.exec(body, f.user, token)).toMatchObject({ createdNoteId: 'created' });
		expect(f.links.json).toHaveBeenLastCalledWith('/gridspace/v1/private/reply', expect.objectContaining({ ...body, ...identity }));
		expect(f.links.privateLink).not.toHaveBeenCalled();
	});
	test.each([GRIDSPACE_CLIENT_PATH, GRIDSPACE_PRIVATE_CLIENT_PATH])('rejects a server credential before resolving an upload or deletion (%s)', async path => {
		const f = setup();
		const links = Object.assign(Object.create(GridspaceLinkService.prototype), { peer: { peerOrigin: origin } });
		f.links.assertPrivateCaller.mockImplementation(links.assertPrivateCaller.bind(links));
		const token = { ...uploader, name: origin + path } as MiAccessToken;
		await expect(f.send(channel, token)).rejects.toMatchObject({ info: { reason: 'AUTHORIZATION_REVOKED' } });
		const channels = mockDeep<GridspaceChannelService>();
		const endpoint = new ChannelDelete(channels, f.links, f.reader, config);
		await expect(endpoint.exec({ ...channel, noteId: 'note', asCurrentAccount: true }, f.user, token)).rejects.toMatchObject({ info: { reason: 'AUTHORIZATION_REVOKED' } });
		expect(f.reader.notes).not.toHaveBeenCalled();
		expect(f.channelAuth.destination).not.toHaveBeenCalled();
		expect(channels.delete).not.toHaveBeenCalled();
	});
	test('rejects ambiguous targets, switched actors, missing scopes and unrelated notes without writing', async () => {
		const f = setup();
		for (const input of [{ ...channel, expectedActorUri: undefined }, { ...channel, expectedActorUri: 'other' },
			{ ...channel, ...conversation }, { ...channel, noteId: 'other' }, { noteId: 'note' }, conversation]) {
			await expect(f.send(input)).rejects.toBeDefined();
		}
		await expect(f.send(channel, grant('write:gridspace-reply'))).rejects.toBeDefined();
		await expect(f.send(channel, { permission: ['write:drive', 'write:gridspace-channel'] } as MiAccessToken)).rejects.toBeDefined();
		f.reader.notes.mockResolvedValueOnce({ notes: [] } as never);
		await expect(f.send(conversation, grant('write:gridspace-reply'))).rejects.toBeDefined();
		expect(f.links.json).not.toHaveBeenCalled();
		expect(f.drive.addFile).not.toHaveBeenCalled();
	});
	test('refuses revoked or archived destinations before saving and removes only the unsent original on revocation', async () => {
		const f = setup();
		for (const patch of [{ canReply: false }, { canAttach: false }, { account: { uri: 'other' } }]) {
			f.links.json.mockResolvedValueOnce({ ...prepared, ...patch });
			await expect(f.send(channel)).rejects.toBeDefined();
		}
		expect(f.drive.addFile).not.toHaveBeenCalled();
		f.links.json.mockResolvedValueOnce(prepared);
		f.check.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('revoked'));
		await expect(f.send(channel)).rejects.toThrow('revoked');
		expect(f.drive.deleteFileSync).toHaveBeenCalledWith(f.original);
		expect(f.links.json).toHaveBeenCalledTimes(4);
	});
	test('only deletes direct posts by the current actor and keeps the web identity option', async () => {
		const f = setup(), channels = mockDeep<GridspaceChannelService>();
		const endpoint = new ChannelDelete(channels, f.links, f.reader, config);
		const body = { ...channel, noteId: 'note', asCurrentAccount: true };
		const note = { ...channel, id: 'note', origin, author: { uri: expectedActorUri } };
		await expect(endpoint.exec({ ...body, asCurrentAccount: false }, f.user, uploader)).rejects.toBeDefined();
		await expect(endpoint.exec(body, f.user, { permission: ['write:gridspace-channel'] } as MiAccessToken)).rejects.toBeDefined();
		for (const change of [{ author: { uri: 'other' } }, { channelId: 'other' }, { origin: 'https://other.example' }, { multiNoteKind: 'root' }]) {
			f.reader.notes.mockResolvedValueOnce({ notes: [{ ...note, ...change }] } as never);
			await expect(endpoint.exec(body, f.user, uploader)).rejects.toBeDefined();
		}
		expect(channels.delete).not.toHaveBeenCalled();
		f.reader.notes.mockResolvedValueOnce({ notes: [note] } as never);
		channels.delete.mockResolvedValue({ deleted: true });
		expect(await endpoint.exec(body, f.user, uploader)).toEqual({ deleted: true });
		await endpoint.exec({ ...body, asCurrentAccount: false }, f.user, null);
		expect(channels.delete).toHaveBeenCalledTimes(2);
	});
});

describe('app action destinations', () => {
	const origin = 'https://r.example';
	const actor = origin + '/users/old';
	const target = { action: 'add-reaction' as const, noteId: 'note', channelId: 'channel', expectedActorUri: actor, reaction: '👍' };
	const placement = { origin, channelId: 'channel', state: 'active' };
	const mirror = { id: 'note', origin, uri: 'https://g.example/notes/local', channelPlacements: [placement] };

	function setup() {
		const f = fixture();
		Object.assign(f.service, { config: { url: 'https://g.example' } });
		const route = { peerOrigin: origin, peerUserId: 'old', key: 'test', check: async () => {}, credential: { linkId: 'link' } };
		f.channelAuth.destination.mockResolvedValue(route as never);
		f.placementActions.destination.mockResolvedValue({ ...route, peerUserId: '', credential: { placementActorId: f.user.id } });
		f.reader.notes.mockResolvedValue({ notes: [mirror] } as never);
		f.links.json.mockResolvedValue({ account: { uri: actor }, canInteract: true, note: mirror });
		return f;
	}

	test.each([false, true])('votes only on an available choice for the prepared actor (conversation=%s)', async dedicated => {
		const f = setup();
		const uri = origin + '/notes/note';
		const request = { action: 'vote' as const, noteId: 'note', choice: 0, ...(dedicated ?
			{ conversationUri: uri, expectedActorUri: 'https://g.example/users/old' } : { channelId: 'channel', expectedActorUri: actor }) };
		const poll = { choices: [{ text: 'a', votes: 1, isVoted: true }] };
		const note = { id: 'note', origin, uri, localOnly: true, poll, ...(dedicated ?
			{ conversationUri: uri, multiNoteKind: 'root', includeDefault: false } : { channelId: 'channel' }) };
		f.reader.notes.mockResolvedValue({ notes: [note] } as never);
		f.links.json.mockResolvedValue({ account: { uri: request.expectedActorUri }, note });
		await expect(f.service.action(f.user, { ...request, choice: 1 }, true)).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
		await expect(f.service.action(f.user, { ...request, expectedActorUri: 'other' }, true)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
		f.reader.notes.mockResolvedValueOnce({ notes: [{ ...mirror, poll }] } as never);
		await expect(f.service.action(f.user, request, true)).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
		expect(f.links.json).not.toHaveBeenCalled();
		expect(await f.service.action(f.user, request, true)).toMatchObject({ note: { poll } });
		expect(f.links.json).toHaveBeenCalledWith('/gridspace/v1/private/action', expect.objectContaining(request));
	});

	test('keeps the source ID, origin and active channel even when the mirror URI belongs to the client', async () => {
		const f = setup();
		expect(await f.service.action(f.user, target, true)).toMatchObject({ note: mirror, account: { uri: actor } });
		expect(f.links.json).toHaveBeenCalledWith('/gridspace/v1/private/action', expect.objectContaining({ ...target, linkId: 'link' }));
	});

	test.each([{ id: 'other' }, { origin: 'https://other.example' }, { channelPlacements: [] },
		{ channelPlacements: [{ ...placement, state: 'removed' }] }, { channelPlacements: [{ ...placement, origin: 'https://other.example' }] },
		{ channelPlacements: [{ ...placement, channelId: 'other' }] }, { multiNoteKind: 'root', includeDefault: false }])('rejects wrong app targets before dispatch and on return (%j)', async patch => {
		const f = setup();
		const changed = { ...mirror, ...patch };
		f.reader.notes.mockResolvedValueOnce({ notes: [changed] } as never);
		await expect(f.service.action(f.user, target, true)).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
		expect(f.links.json).not.toHaveBeenCalled();
		f.links.json.mockResolvedValue({ account: { uri: actor }, note: changed });
		await expect(f.service.action(f.user, target, true)).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
	});

	test('stops a mismatched account before dispatch and rejects a different prepare identity', async () => {
		const f = setup();
		await expect(f.service.action(f.user, { ...target, expectedActorUri: origin + '/users/other' }, true)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
		expect(f.links.json).not.toHaveBeenCalled();
		f.links.json.mockResolvedValue({ account: { uri: origin + '/users/other' }, note: mirror });
		await expect(f.service.action(f.user, { action: 'prepare', noteId: target.noteId, channelId: target.channelId }, true)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
	});

	test('routes a dedicated placement by conversation and returns the freshly authorized note', async () => {
		const f = setup();
		const uri = origin + '/notes/note';
		const note = { ...mirror, uri, conversationUri: uri, multiNoteKind: 'root', includeDefault: false };
		const request = { ...target, conversationUri: uri, channelId: undefined, expectedActorUri: 'https://g.example/users/old' };
		f.reader.notes.mockResolvedValue({ notes: [note] } as never);
		f.links.json.mockResolvedValue({ account: { uri: request.expectedActorUri }, note: { ...note, channelPlacements: [] } });
		expect(await f.service.action(f.user, request, true)).toMatchObject({ note });
		expect(f.links.json).toHaveBeenCalledWith('/gridspace/v1/private/action', expect.objectContaining({ conversationUri: uri, placementActorId: f.user.id }));
		expect(f.channelAuth.destination).not.toHaveBeenCalled();
		await expect(f.service.action(f.user, { ...request, conversationUri: origin + '/notes/other' }, true)).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
		expect(f.links.json).toHaveBeenCalledOnce();
	});
});

describe('delegated actions', () => {
	test.each([true, false])('action responses apply the same embedded-source filter as ordinary reads (%s)', async readable => {
		const f = fixture();
		f.links.json.mockResolvedValue({ note: { id: 'note', renote: { id: 'original', text: 'Original content', filterActors: [], renote: { text: 'deeper' } } } });
		f.reader.localAllows.mockResolvedValue(readable);
		const result = await f.service.action(f.user, { action: 'react', noteId: 'note', reaction: '👍' });
		if (readable) { expect(result.note.renote).toEqual({ id: 'original', text: 'Original content' }); } else expect(result.note).not.toHaveProperty('renote');
		expect(f.reader.localAllows).toHaveBeenCalledOnce();
	});
	test('channel extra reactions use the old local identity and require channel permission', async () => {
		const f = fixture();
		const input = { action: 'remove-reaction' as const, noteId: 'note', channelId: 'channel', reaction: '🎉' };
		f.reader.readableSourceNote.mockResolvedValue({ id: 'note', channelId: 'channel', userHost: null } as MiNote);
		f.links.hasChannelScope.mockResolvedValue(false);
		await expect(f.service.peerAction(input, async () => {})).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
		expect(f.extended.deleteUnlocked).not.toHaveBeenCalled();
		f.links.hasChannelScope.mockResolvedValue(true);
		await f.service.peerAction(input, async () => {});
		expect(f.extended.deleteUnlocked).toHaveBeenCalledWith(f.user, expect.objectContaining({ channelId: 'channel' }), '🎉', false, false);
		f.links.authorizePrivate.mockResolvedValue({ localUserId: f.user.id, initiator: true } as MiGridspaceLink);
		await expect(f.service.peerAction(input, async () => {})).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
		expect(f.extended.deleteUnlocked).toHaveBeenCalledTimes(1);
	});
	test.each(['add-reaction', 'remove-reaction'] as const)('%s requires explicit scope and source visibility under the lock', async action => {
		const f = fixture(); const input = { action, noteId: 'note', reaction: '👍' };
		f.links.hasActionScope.mockResolvedValue(false);
		await expect(f.service.peerAction(input, async () => {})).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
		expect(f.extended.createUnlocked).not.toHaveBeenCalled(); expect(f.extended.deleteUnlocked).not.toHaveBeenCalled();
		f.links.hasActionScope.mockResolvedValue(true);
		f.reader.readableSourceNote.mockResolvedValueOnce({ id: 'note', channelId: null, userHost: null } as MiNote).mockResolvedValue(null);
		await expect(f.service.peerAction(input, async () => {})).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
		expect(f.links.lockReplyAuthorization).toHaveBeenCalled();
		expect(f.extended.createUnlocked).not.toHaveBeenCalled(); expect(f.extended.deleteUnlocked).not.toHaveBeenCalled();
	});
	test('retries membership operations without toggling, preserving the source identity', async () => {
		const f = fixture();
		f.extended.createUnlocked.mockRejectedValue(new IdentifiableError('51c42bb4-931a-456b-bff7-e5a8a70dd298'));
		await f.service.peerAction({ action: 'add-reaction', noteId: 'note', reaction: '👍' }, async () => {});
		expect(f.extended.createUnlocked).toHaveBeenCalledWith(f.user, expect.objectContaining({ id: 'note' }), '👍', false, false, { host: 'r.example', manager: f.db.manager });
		f.extended.deleteUnlocked.mockRejectedValue(new IdentifiableError('60527ec9-b4cb-4a88-a6bd-32d3ad26817d'));
		await f.service.peerAction({ action: 'remove-reaction', noteId: 'note', reaction: '👍' }, async () => {});
		expect(f.extended.deleteUnlocked).toHaveBeenCalledWith(f.user, expect.objectContaining({ id: 'note' }), '👍', false, false);
		f.extended.createUnlocked.mockRejectedValue(new IdentifiableError('extended-reaction-limit'));
		await expect(f.service.peerAction({ action: 'add-reaction', noteId: 'note', reaction: '👍' }, async () => {})).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
	});
	test('forwards only action parameters and uses server-held credentials', async () => {
		const f = fixture();
		await f.service.action(f.user, { action: 'react', noteId: 'note', reaction: '👍', i: 'session-secret', accessToken: 'attacker', localUserId: 'other' } as ActionOptions);
		expect(f.links.json).toHaveBeenCalledWith('/gridspace/v1/private/action', { action: 'react', noteId: 'note', channelId: undefined, reaction: '👍', choice: undefined, untilId: undefined, limit: undefined, accessToken: 'peer-secret', linkId: 'link' });
		expect(f.links.checkPrivateUnchanged).toHaveBeenCalled();
	});
	test('does not send an operation when the destination blocks the note', async () => {
		const f = fixture(); f.reader.notes.mockResolvedValue({ notes: [] } as never);
		await expect(f.service.action(f.user, { action: 'react', noteId: 'note', reaction: '👍' })).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
		expect(f.links.json).not.toHaveBeenCalled();
	});
	test('requires explicit write consent and honors the source upload cap', async () => {
		const f = fixture(); f.links.hasActionScope.mockResolvedValue(false);
		await expect(f.service.peerUpload({ noteId: 'note', name: 'x', data: 'eA==' }, async () => {})).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
		f.links.hasActionScope.mockResolvedValue(true);
		await expect(f.service.peerUpload({ noteId: 'note', name: 'x', data: Buffer.alloc(1025).toString('base64') }, async () => {})).rejects.toMatchObject({ code: 'FILE_REJECTED' });
		expect(f.drive.addFile).not.toHaveBeenCalled();
	});
	test('removes only its new upload if readability disappears during processing', async () => {
		const f = fixture(); const file = { id: 'newfile' } as MiDriveFile;
		f.drive.addFile.mockImplementation(async () => { f.reader.readableSourceNote.mockResolvedValue(null); return file; });
		await expect(f.service.peerUpload({ noteId: 'note', name: 'x', data: 'eA==' }, async () => {})).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
		expect(f.links.lockReplyAuthorization).toHaveBeenCalled();
		expect(f.drive.addFile).toHaveBeenCalledWith(expect.objectContaining({ force: true }));
		expect(f.drive.deleteFileSync).toHaveBeenCalledWith(file);
	});
});
