/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { ApiError } from '@/server/api/error.js';
import { expect, test, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { DataSource } from 'typeorm';
import type { ModuleRef } from '@nestjs/core';
import type { Config } from '@/config.js';
import type { MiLocalUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import NoteState from '@/server/api/endpoints/notes/state.js';
import { GridspaceLinkError, GridspaceLinkService } from './GridspaceLinkService.js';
import type { MiGridspaceLink } from '@/models/Gridspace.js';
import { MiClip } from '@/models/Clip.js';
import { GridspaceNoteMenuService } from './GridspaceNoteMenuService.js';
import type { GridspacePrivateService } from './GridspacePrivateService.js';
import type { MiAccessToken } from '@/models/AccessToken.js';
import NoteMenu from '@/server/api/endpoints/gridspace/note-menu.js';
import { GRIDSPACE_CLIENT_PATH, GRIDSPACE_PRIVATE_CLIENT_PATH } from './link-crypto.js';
import type { NoteMenuPeerRequest } from './note-menu-protocol.js';

function fixture() {
 const db = mockDeep<DataSource>(), modules = mockDeep<ModuleRef>();
 const links = mockDeep<GridspaceLinkService>(), reader = mockDeep<GridspacePrivateService>();
 const user = { id: 'old', host: null } as MiLocalUser;
 const repo = { findOneBy: vi.fn(async () => user), existsBy: vi.fn(async () => false) };
 db.getRepository.mockReturnValue(repo as never); db.manager.getRepository.mockReturnValue(repo as never);
 db.transaction.mockImplementation((async (work: (manager: unknown) => unknown) => work(db.manager)) as never);
 links.authorizePrivate.mockResolvedValue({ localUserId: 'old' } as MiGridspaceLink);
 links.hasActionScope.mockResolvedValue(true);
 links.privateLink.mockResolvedValue({ peerOrigin: 'https://r.example', peerUserId: 'old' } as MiGridspaceLink);
 links.privateCredential.mockReturnValue({ accessToken: 'secret', linkId: 'link' });
 reader.readableSourceNote.mockResolvedValue({ id: 'note', userId: 'author', channelId: null } as never);
 reader.notes.mockResolvedValue({ notes: [{ id: 'note' }] } as never);
 const native = vi.fn(async (path: string) => path === 'ep:notes/state' ? { isFavorited: false, isMutedThread: false } : path === 'ep:clips/list' ? [{ id: 'clip', name: 'Private', secret: 'not forwarded' }] : undefined);
 const execute = vi.fn((..._args: unknown[]) => undefined);
 modules.get.mockImplementation(((path: string) => ({ exec: async (...args: unknown[]) => { execute(path, ...args); return native(path); } })) as never);
 const service = new GridspaceNoteMenuService(db, { url: 'https://r.example', gridspace: { enabled: true, peerUrl: 'https://r.example' } } as Config, links, reader, modules);
 const input = { action: 'favorite', noteId: 'note', expectedActorUri: 'https://r.example/users/old' } as NoteMenuPeerRequest;
 return { service, db, repo, links, reader, modules, native, execute, user, input };
}

function appFixture() {
 const f = fixture();
 const origin = 'https://r.example';
 const actorUri = origin + '/users/old';
 const link = { peerOrigin: origin, peerUserId: 'old', initiator: true, privateMutualGrantId: 'pair', privateMutualReady: true };
 const post = { origin, id: 'note', uri: origin + '/notes/note', channelId: 'ch', author: { uri: origin + '/users/author' }, canQuoteOutside: true };
 const clip = { id: 'clip', userId: 'old', isPublic: false };
 const result = { actorUri, canWrite: true, isOwn: false, isPinned: false, isFavorited: false, isMutedThread: false, deleted: false,
  clips: [{ id: 'clip', name: 'Clip', extra: true }], translation: { sourceLang: 'JA', text: 'test' }, gridspaceDeleteTarget: { noteId: 'unexpected' } };
 const config = { url: 'https://g.example', gridspace: { enabled: true, channelRole: 'client', peerUrl: origin } } as Config;
 const endpoint = new NoteMenu(new GridspaceNoteMenuService(f.db, config, f.links, f.reader, f.modules), f.links);
 f.links.privateLink.mockResolvedValue(link as MiGridspaceLink);
 const guard = Object.assign(Object.create(GridspaceLinkService.prototype), { peer: { peerOrigin: origin } });
 f.links.assertPrivateCaller.mockImplementation(guard.assertPrivateCaller.bind(guard));
 f.reader.notes.mockResolvedValue({ notes: [post] } as never);
 f.reader.collections.mockResolvedValue({ origin, clipsList: [clip] } as never);
 f.links.json.mockImplementation(async path => path === '/gridspace/v1/private/check' ? { canInteract: true } : result);
 const scopes = ['read:gridspace-private', 'read:account', 'write:gridspace-actions'];
 const invoke = (params: object, permission = scopes, name = 'app') => endpoint.exec({ noteId: 'note', channelId: 'ch', expectedActorUri: actorUri, ...params }, f.user, { name, permission } as MiAccessToken);
 return { ...f, origin, link, post, clip, result, scopes, invoke, endpoint };
}

test.each([
 ['state', '', {}], ['clips', '', {}], ['translate', '', { targetLang: 'en' }],
 ['favorite', 'write:favorites', {}], ['unfavorite', 'write:favorites', {}],
 ['mute-thread', 'write:account', {}], ['unmute-thread', 'write:account', {}],
 ['clip-create', 'write:account', { name: 'New' }], ['clip-add', 'write:account', { clipId: 'clip' }],
 ['clip-remove', 'write:account', { clipId: 'clip' }], ['report', 'write:report-abuse', { comment: 'test' }],
] as const)('binds app %s to a channel, grant, actor and both visibility checks', async (action, scope, params) => {
 const f = appFixture();
 const args = { action, ...params };
 const permissions = scope ? [...f.scopes, scope] : f.scopes;
 for (const missing of ['read:gridspace-private', 'read:account', ...(scope ? [scope] : [])]) {
  await expect(f.invoke(args, permissions.filter(s => s !== missing))).rejects.toMatchObject({ code: 'GRIDSPACE_ACTION_UNAVAILABLE' });
 }
 expect(f.links.privateLink).not.toHaveBeenCalled();
 const result = await f.invoke({ ...args, accessToken: 'injected', localUserId: 'other' }, permissions);
 const verb = action === 'clip-add' || action === 'clip-create' ? action + '-private' : action;
 expect(f.links.json).toHaveBeenLastCalledWith('/gridspace/v1/private/note-menu', expect.objectContaining({
  action: verb, ...params, noteId: 'note', channelId: 'ch', expectedActorUri: f.result.actorUri, accessToken: 'secret',
 }));
 expect(f.reader.notes).toHaveBeenCalledTimes(2);
 expect(f.links.checkPrivateUnchanged).toHaveBeenCalledTimes(2);
 expect(result).not.toHaveProperty('gridspaceDeleteTarget');
 expect(result.clips).toEqual(action === 'clips' ? [{ id: 'clip', name: 'Clip' }] : []);
 expect(result.translation).toEqual(action === 'translate' ? f.result.translation : undefined);
});

test('apps cannot use Web-only operations, peer tokens, ambiguous routes or mismatched accounts', async () => {
 const f = appFixture();
 const scope = [...f.scopes, 'write:account', 'write:notes', 'write:favorites', 'write:report-abuse'];
 for (const patch of [{ channelId: undefined }, { conversationUri: 'other' }, { expectedActorUri: undefined }, { expectedActorUri: 'other' },
  { action: 'delete' }, { action: 'pin' }, { action: 'unpin' }, { action: 'clip-create', name: 'new', isPublic: true },
  { action: 'clip-add' }, { action: 'translate' }, { action: 'report', comment: ' ' }]) {
  await expect(f.invoke(patch, scope)).rejects.toMatchObject({ code: 'GRIDSPACE_ACTION_UNAVAILABLE' });
 }
 for (const path of [GRIDSPACE_CLIENT_PATH, GRIDSPACE_PRIVATE_CLIENT_PATH]) {
  await expect(f.invoke({}, scope, f.origin + path)).rejects.toMatchObject({ info: { reason: 'AUTHORIZATION_REVOKED' } });
 }
 for (const patch of [{ initiator: false }, { privateMutualReady: false }, { privateMutualGrantId: null }, { peerOrigin: 'https://other.example' }]) {
  f.links.privateLink.mockResolvedValueOnce({ ...f.link, ...patch } as MiGridspaceLink);
  await expect(f.invoke({})).rejects.toBeDefined();
 }
 expect(f.links.json).not.toHaveBeenCalled();
 await f.endpoint.exec({ action: 'pin', noteId: 'note', expectedActorUri: f.result.actorUri }, f.user, null);
 expect(f.links.json).toHaveBeenCalledOnce();
});

test.each([{ id: 'other' }, { origin: 'other' }, { uri: 'https://g.example/notes/note' }, { channelId: 'other' },
 { channel: { id: 'other' } }, { multiNoteKind: 'root' }, { conversationUri: 'other' }])('rejects a substituted target before dispatch and after the response %j', async change => {
 const f = appFixture();
 const changed = { notes: [{ ...f.post, ...change }] };
 f.reader.notes.mockResolvedValueOnce(changed as never);
 await expect(f.invoke({})).rejects.toBeDefined();
 expect(f.links.json).not.toHaveBeenCalled();
 f.reader.notes.mockResolvedValueOnce({ notes: [f.post] } as never).mockResolvedValueOnce(changed as never);
 await expect(f.invoke({})).rejects.toBeDefined();
 expect(f.links.json).toHaveBeenCalledOnce();
});

test('rejects changed grants and wrong actors, and never dispatches reports against either identity', async () => {
 const f = appFixture();
 for (const uri of [f.result.actorUri, 'https://g.example/users/old']) {
  f.reader.notes.mockResolvedValueOnce({ notes: [{ ...f.post, author: { uri } }] } as never);
  await expect(f.invoke({ action: 'report', comment: 'test' }, [...f.scopes, 'write:report-abuse'])).rejects.toBeDefined();
 }
 f.links.checkPrivateUnchanged.mockRejectedValueOnce(new GridspaceLinkError('AUTHORIZATION_REVOKED'));
 await expect(f.invoke({})).rejects.toBeDefined();
 expect(f.links.json).not.toHaveBeenCalled();
 f.links.json.mockResolvedValueOnce({ ...f.result, actorUri: 'other' });
 await expect(f.invoke({})).rejects.toBeDefined();
 f.links.checkPrivateUnchanged.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new GridspaceLinkError('AUTHORIZATION_REVOKED'));
 await expect(f.invoke({})).rejects.toBeDefined();
});

test('rejects foreign or public clips and non-exportable posts before adding or creating a clip', async () => {
 const f = appFixture();
 const access = [...f.scopes, 'write:account'];
 for (const patch of [{ id: 'other' }, { userId: 'other' }, { isPublic: true }]) {
  f.reader.collections.mockResolvedValueOnce({ origin: f.origin, clipsList: [{ ...f.clip, ...patch }] } as never);
  await expect(f.invoke({ action: 'clip-add', clipId: 'clip' }, access)).rejects.toBeDefined();
 }
 f.reader.notes.mockResolvedValue({ notes: [{ ...f.post, canQuoteOutside: false }] } as never);
 await expect(f.invoke({ action: 'clip-add', clipId: 'clip' }, access)).rejects.toBeDefined();
 await expect(f.invoke({ action: 'clip-create', name: 'new' }, access)).rejects.toBeDefined();
 expect(f.links.json).not.toHaveBeenCalled();
});

test('uses the source identity and checks authorization under a lock before mutating', async () => {
 const f = fixture();
 const result = await f.service.peer(f.input, async () => {});
 expect(result.isFavorited).toBe(true);
 expect(f.links.lockReplyAuthorization).toHaveBeenCalled();
 expect(f.execute).toHaveBeenCalledWith('ep:notes/favorites/create', { noteId: 'note' }, f.user, null);
});

test.each(['actor', 'scope', 'visibility', 'revocation'] as const)('rejects %s failure before a mutation', async reason => {
 const f = fixture();
 if (reason === 'actor') f.input.expectedActorUri = 'https://r.example/users/other';
 if (reason === 'scope') f.links.hasActionScope.mockResolvedValue(false);
 if (reason === 'visibility') f.reader.readableSourceNote.mockResolvedValue(null);
 if (reason === 'revocation') f.links.lockReplyAuthorization.mockRejectedValue(Error('revoked'));
 await expect(f.service.peer(f.input, async () => {})).rejects.toThrow();
 expect(f.execute.mock.calls.some(([path]) => path === 'ep:notes/favorites/create')).toBe(false);
});

test('lists only the native source-account clips without exposing extra fields', async () => {
 const f = fixture();
 const result = await f.service.peer({ ...f.input, action: 'clips' }, async () => {});
 expect(result.clips).toEqual([{ id: 'clip', name: 'Private' }]);
 expect(f.execute).toHaveBeenCalledWith('ep:clips/list', { limit: 100 }, f.user, null);
});

test('only allows removing from a clip owned by the source account', async () => {
 const f = fixture();
 await expect(f.service.peer({ ...f.input, action: 'clip-remove', clipId: 'foreign' }, async () => {})).rejects.toThrow();
 expect(f.execute.mock.calls.some(([path]) => path === 'ep:clips/remove-note')).toBe(false);
 f.db.manager.getRepository.mockImplementation(((entity: unknown) => entity === MiClip ? { existsBy: vi.fn(async () => true) } : f.repo) as never);
 await f.service.peer({ ...f.input, action: 'clip-remove', clipId: 'owned' }, async () => {});
 expect(f.execute).toHaveBeenCalledWith('ep:clips/remove-note', { noteId: 'note', clipId: 'owned' }, f.user, null);
});

test.each(['delete', 'pin', 'unpin'] as const)('does not grant source moderator privileges for %s', async action => {
 const f = fixture();
 await expect(f.service.peer({ ...f.input, action }, async () => {})).rejects.toThrow();
});

test('deletes an own source note using the source account and rechecks the grant under the lock', async () => {
 const f = fixture();
 f.reader.readableSourceNote.mockResolvedValue({ id: 'note', userId: 'old', channelId: null } as never);
 const result = await f.service.peer({ ...f.input, action: 'delete' }, async () => {});
 expect(result.deleted).toBe(true);
 expect(f.links.lockReplyAuthorization).toHaveBeenCalled();
 expect(f.execute).toHaveBeenCalledWith('ep:notes/delete', { noteId: 'note' }, f.user, null);
 expect(f.links.authorizePrivate).toHaveBeenCalledTimes(2);
});

test.each(['actor', 'scope', 'lock'] as const)('does not delete an own source note after %s changes', async reason => {
 const f = fixture();
 f.reader.readableSourceNote.mockResolvedValue({ id: 'note', userId: 'old', channelId: null } as never);
 if (reason === 'actor') f.input.expectedActorUri = 'https://r.example/users/other';
 if (reason === 'scope') f.links.hasActionScope.mockResolvedValue(false);
 if (reason === 'lock') f.links.lockReplyAuthorization.mockRejectedValue(new GridspaceLinkError('AUTHORIZATION_REVOKED'));
 await expect(f.service.peer({ ...f.input, action: 'delete' }, async () => {})).rejects.toThrow();
 expect(f.execute.mock.calls.some(([path]) => path === 'ep:notes/delete')).toBe(false);
});

test.each(['', '/activity'])('offers a source delete target only for the linked author (%s)', async suffix => {
 const f = fixture();
 f.links.privateLink.mockResolvedValue({ peerOrigin: 'https://r.example', peerUserId: 'old', privateTokenCipher: 'encrypted' } as MiGridspaceLink);
 f.repo.existsBy.mockResolvedValue(true);
 const note = { uri: 'https://r.example/notes/source' + suffix, userHost: 'r.example', userId: 'remote', channelId: null } as MiNote;
 expect(await f.service.deleteTarget(f.user, note)).toEqual({ noteId: 'source', actorUri: 'https://r.example/users/old' });
 expect(f.repo.existsBy).toHaveBeenLastCalledWith({ id: 'remote', host: 'r.example', uri: 'https://r.example/users/old', isSuspended: false, isDeleted: false });
 expect(f.links.json).not.toHaveBeenCalled();
});

test.each(['local', 'author', 'unlinked', 'grant', 'host', 'uri'] as const)('omits the source deletion hint for %s notes', async reason => {
 const f = fixture();
 f.links.privateLink.mockResolvedValue({ peerOrigin: 'https://r.example', peerUserId: 'old', privateTokenCipher: 'encrypted' } as MiGridspaceLink);
 f.repo.existsBy.mockResolvedValue(reason !== 'author');
 const note = { uri: 'https://r.example/notes/source', userHost: 'r.example', userId: 'remote' } as MiNote;
 if (reason === 'local') note.userHost = null;
 if (reason === 'unlinked') f.links.privateLink.mockRejectedValue(new GridspaceLinkError('LINK_REVOKED'));
 if (reason === 'grant') f.links.privateLink.mockResolvedValue({ peerOrigin: 'https://r.example', peerUserId: 'old', privateTokenCipher: null } as MiGridspaceLink);
 if (reason === 'host') note.userHost = 'other.example';
 if (reason === 'uri') note.uri = 'https://other.example/notes/source';
 expect(await f.service.deleteTarget(f.user, note)).toBeUndefined();
 expect(f.links.json).not.toHaveBeenCalled();
});

test('notes/state keeps native state and returns the advisory linked deletion target', async () => {
 const f = fixture();
 const note = { id: 'copy', userId: 'remote', userHost: 'r.example', uri: 'https://r.example/notes/source' } as MiNote;
 const notes = { findOneByOrFail: vi.fn(async () => note) };
 const favorites = { count: vi.fn(async () => 1) }, mutings = { count: vi.fn(async () => 0) };
 const target = { noteId: 'source', actorUri: 'https://r.example/users/old' };
 const menu = { deleteTarget: vi.fn(async () => target) };
 const endpoint = new NoteState(notes as never, mutings as never, favorites as never, menu as never);
 expect(await endpoint.exec({ noteId: 'copy' }, f.user, null)).toEqual({ isFavorited: true, isMutedThread: false, gridspaceDeleteTarget: target });
 expect(menu.deleteTarget).toHaveBeenCalledWith(f.user, note);
});

test('does not forward browser credentials or operate on a locally unreadable note', async () => {
 const f = fixture();
 f.links.json.mockResolvedValue({ actorUri: 'https://r.example/users/old' });
 await f.service.menu(f.user, { ...f.input, accessToken: 'attacker', localUserId: 'other' } as never);
 expect(f.links.json).toHaveBeenCalledWith('/gridspace/v1/private/note-menu', expect.objectContaining({ accessToken: 'secret' }));
 expect(f.links.json.mock.calls[0][1]).not.toHaveProperty('localUserId', 'other');
 f.links.json.mockClear(); f.reader.notes.mockResolvedValue({ notes: [] } as never);
 await expect(f.service.menu(f.user, f.input)).rejects.toThrow(); expect(f.links.json).not.toHaveBeenCalled();
});

test.each(['state', 'clips'] as const)('rechecks the grant after reading %s', async action => {
 const f = fixture();
 f.links.authorizePrivate.mockResolvedValueOnce({ localUserId: 'old' } as MiGridspaceLink).mockRejectedValue(Error('revoked'));
 await expect(f.service.peer({ ...f.input, action }, async () => {})).rejects.toThrow('revoked');
});

test.each(['state', 'clips'] as const)('rechecks note visibility after reading %s', async action => {
 const f = fixture();
 f.reader.readableSourceNote.mockResolvedValueOnce({ id: 'note', userId: 'author', channelId: null } as never).mockResolvedValue(null);
 await expect(f.service.peer({ ...f.input, action }, async () => {})).rejects.toThrow();
});

test('clip chooser requires action permission', async () => {
 const f = fixture(); f.links.hasActionScope.mockResolvedValue(false);
 await expect(f.service.peer({ ...f.input, action: 'clips' }, async () => {})).rejects.toThrow();
 expect(f.execute.mock.calls.some(([path]) => path === 'ep:clips/list')).toBe(false);
});

test('an already desired favorite returns the requested state', async () => {
 const f = fixture();
 f.native.mockImplementation(async path => {
  if (path === 'ep:notes/state') return { isFavorited: false, isMutedThread: false };
  if (path === 'ep:notes/favorites/create') throw new ApiError({ message: 'Already', code: 'ALREADY_FAVORITED', id: 'duplicate' });
  return undefined;
 });
 expect((await f.service.peer(f.input, async () => {})).isFavorited).toBe(true);
});

test('a new clip is removed if adding its first note fails', async () => {
 const f = fixture();
 f.native.mockImplementation(async path => {
  if (path === 'ep:notes/state') return { isFavorited: false, isMutedThread: false };
  if (path === 'ep:clips/create') return { id: 'created' };
  if (path === 'ep:clips/add-note') throw Error('write failed');
  return undefined;
 });
 await expect(f.service.peer({ ...f.input, action: 'clip-create', name: 'New' }, async () => {})).rejects.toThrow('write failed');
 expect(f.execute).toHaveBeenCalledWith('ep:clips/delete', { clipId: 'created' }, f.user, null);
});
