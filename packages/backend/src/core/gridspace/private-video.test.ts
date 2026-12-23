/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { MiAccessToken } from '@/models/AccessToken.js';
import type { MiLocalUser } from '@/models/User.js';
import PrivateVideo, { meta } from '@/server/api/endpoints/gridspace/private-video.js';
import { GridspacePrivateService } from './GridspacePrivateService.js';
import { GridspaceLinkService } from './GridspaceLinkService.js';
import { GRIDSPACE_PRIVATE_CLIENT_PATH } from './link-crypto.js';
import * as video from './private-video.js';

const origin = 'https://viewer.example';
const peerOrigin = 'https://source.example';
const viewer = { id: 'reader' } as MiLocalUser;
const request = { noteId: 'note', fileId: 'file', channelId: 'channel', offset: 2, length: 8 };
const chunk = { data: 'Y2RlZg==', type: 'video/mp4', offset: 2, total: 6 };
const file = { id: 'file', type: 'video/mp4', size: 6 };
const note = { id: 'note', origin: peerOrigin, uri: peerOrigin + '/notes/note', channelId: 'channel', files: [file] };

function fixture() {
	const check = vi.fn().mockResolvedValue(undefined);
	const json = vi.fn().mockResolvedValue({ ...chunk, url: 'not forwarded', accessKey: 'not forwarded' });
	const notes = vi.fn().mockResolvedValue({ notes: [note] });
	const links = { json, checkPrivateUnchanged: check, privateLink: async () => ({}), privateCredential: () => ({ linkId: 'link' }) };
	const service: GridspacePrivateService = Object.assign(Object.create(GridspacePrivateService.prototype), {
		peer: { origin, peerOrigin }, notes, links,
		channelAuth: { destination: async () => ({ check, credential: { channelActorId: viewer.id } }) },
	});
	return { service, notes, json, check };
}

test('the app endpoint accepts a private reader, never a server credential or supplied URL', async () => {
	const { service, check, notes, json } = fixture();
	const links = mockDeep<GridspaceLinkService>();
	links.assertPrivateCaller.mockImplementation(GridspaceLinkService.prototype.assertPrivateCaller.bind({ enabled: () => ({ peerOrigin }) } as unknown as GridspaceLinkService));
	const endpoint = new PrivateVideo(service, links);
	expect(meta.kind).toBe('read:gridspace-private');
	const token = { permission: [meta.kind], name: 'viewer' } as MiAccessToken;
	await expect(endpoint.exec(request, viewer, { ...token, name: peerOrigin + GRIDSPACE_PRIVATE_CLIENT_PATH })).rejects.toMatchObject({ code: 'GRIDSPACE_PRIVATE_UNAVAILABLE' });
	expect(json).not.toHaveBeenCalled();
	const result = await endpoint.exec({ ...request, url: 'https://ignored.example/', channelActorId: 'other' }, viewer, token);
	expect(result).toEqual(chunk);
	expect(json).toHaveBeenCalledWith('/gridspace/v1/private/video', { ...request, channelActorId: viewer.id }, true, 1036);
	expect(notes).toHaveBeenCalledTimes(2);
	expect(check).toHaveBeenCalledTimes(2);
});

test('a non-channel private video retains its viewer-bound link', async () => {
	const { service, notes, json, check } = fixture();
	notes.mockResolvedValue({ notes: [{ ...note, channelId: null }] });
	const input = { ...request, channelId: undefined };
	expect(await service.video(viewer, input)).toEqual(chunk);
	expect(json).toHaveBeenCalledWith('/gridspace/v1/private/video', { ...input, linkId: 'link' }, true, 1036);
	expect(check).toHaveBeenCalledTimes(2);
});

test.each([{ id: 'other' }, { files: [{ ...file, id: 'other' }] }, { files: [{ ...file, type: 'audio/mp4' }] },
	{ channelId: 'other' }, { origin: 'https://wrong.example' },
	{ channelId: null, channelPlacements: [{ origin: peerOrigin, channelId: 'channel', state: 'removed' }] },
])('blocks mismatched or revoked targets before reading %o', async change => {
	const { service, notes, json } = fixture();
	notes.mockResolvedValue({ notes: [{ ...note, ...change }] });
	await expect(service.video(viewer, request)).rejects.toThrow();
	expect(json).not.toHaveBeenCalled();
});

test('local dedicated posts require the same active placement after reading and never send file data to the peer', async () => {
	const { service, notes, json } = fixture();
	const local = { ...note, origin, uri: origin + '/notes/note', localOnly: true, multiNoteKind: 'root', includeDefault: false, channelId: null,
		channelPlacements: [{ origin: peerOrigin, channelId: 'channel', state: 'active' }] };
	notes.mockResolvedValue({ notes: [local] });
	Object.assign(service, { db: { getRepository: () => ({ findOneBy: async () => file }) } });
	const read = vi.spyOn(video, 'readVideoChunk').mockResolvedValue(chunk);
	try {
		expect(await service.video(viewer, request)).toEqual(chunk);
		notes.mockResolvedValueOnce({ notes: [local] }).mockResolvedValueOnce({ notes: [] });
		await expect(service.video(viewer, request)).rejects.toThrow();
		expect(json).not.toHaveBeenCalled();
	} finally { read.mockRestore(); }
});

test('revocation, changed video metadata and a dropped attachment invalidate an in-flight chunk', async () => {
	const { service, notes, check } = fixture();
	check.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('revoked'));
	await expect(service.video(viewer, request)).rejects.toThrow('revoked');
	for (const files of [[], [{ ...file, size: 7 }]]) {
		notes.mockResolvedValueOnce({ notes: [note] }).mockResolvedValueOnce({ notes: [{ ...note, files }] });
		await expect(service.video(viewer, request)).rejects.toThrow();
	}
});

test.each([{ offset: 3 }, { total: 7 }, { total: 2 }, { data: 'aaaa' }, { data: 'Y2RlZg!?' }, { type: 'audio/mp4' }])('rejects malformed peer chunks %o', async change => {
	const { service, json } = fixture();
	json.mockResolvedValueOnce({ ...chunk, ...change });
	await expect(service.video(viewer, request)).rejects.toThrow();
});
