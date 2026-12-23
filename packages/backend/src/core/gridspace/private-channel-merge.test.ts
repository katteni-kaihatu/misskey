/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { DataSource } from 'typeorm';
import { loadConfig } from '@/config.js';
import type { MiLocalUser } from '@/models/User.js';
import { GridspacePrivateService } from './GridspacePrivateService.js';
import { GridspacePlacementService } from './GridspacePlacementService.js';
import { mergeChannelPages } from './private-channel-merge.js';
import type { PrivatePeerRequest, PrivateWireNote } from './private-protocol.js';

const origin = 'https://client.example';
const peerOrigin = 'https://source.example';
const viewer = { id: 'viewer' } as MiLocalUser;
const at = (id: string) => new Date(Number(id)).toISOString();
const wire = (id: string, host = peerOrigin) => ({
	id, createdAt: at(id), origin: host, uri: host + '/notes/' + id, filterActors: [],
}) as unknown as PrivateWireNote;

const config = loadConfig();
const db = new DataSource({ type: 'postgres', host: config.db.host, port: config.db.port, username: config.db.user, password: config.db.pass, database: config.db.db });
beforeAll(async () => { await db.initialize(); });
afterAll(async () => { await db.destroy(); });

test('an empty filtered window cannot skip newer unread peer notes or break ties', () => {
	const state = { local: null, remote: null, localHead: null, remoteHead: null, expires: 1 };
	const local = { notes: [] as PrivateWireNote[], head: '90', next: '70', scannedThrough: at('70') };
	const remote = { notes: [wire('80'), wire('70'), wire('50')], head: '80', next: null, scannedThrough: at('50') };
	const first = mergeChannelPages(state, local, remote, 3);
	expect(first.notes.map(n => n.id)).toEqual(['80']);
	expect(first.cursor).toMatchObject({ local: '70', remote: '80', localHead: '90', remoteHead: '80' });
	const second = mergeChannelPages(first.cursor!, { ...local, notes: [wire('60', origin)], next: null },
		{ ...remote, notes: remote.notes.slice(1) }, 3);
	expect(second.notes.map(n => n.id)).toEqual(['70', '60', '50']);
	expect(second.cursor).toBeNull();
});

test('the eight newer dedicated posts precede peer rows and do not consume the rest of their page', () => {
	const local = ['99', '98', '97', '96', '95', '94', '93', '92', '70', '60'].map(id => wire(id, origin));
	const remote = ['91', '90', '89', '88', '87', '86', '85', '84', '83', '82'].map(id => wire(id));
	const page = (notes: PrivateWireNote[]) => ({ notes, head: notes[0].id, next: notes.at(-1)!.id, scannedThrough: notes.at(-1)!.createdAt });
	const state = { local: null, remote: null, localHead: null, remoteHead: null, expires: 1 };
	const first = mergeChannelPages(state, page(local), page(remote), 10);
	expect(first.notes).toEqual([...local.slice(0, 8), ...remote.slice(0, 2)]);
	expect(first.cursor).toMatchObject({ local: '92', remote: '90' });
	expect(first.scannedThrough).toBe(at('90'));
});

test('channel reads require the current placement for both the guest actor and linked identity', async () => {
	const row = { noteId: '90', canonicalUri: origin + '/notes/90', peerOrigin, channelId: 'channel', placementId: 'placement' };
	const findBy = vi.fn(async () => [row]);
	const lookup = vi.fn(async (_name: string, input: { viewerActorUri: string }) => ({
		items: input.viewerActorUri === peerOrigin + '/users/linked' ? [] : [{ placementId: 'placement', name: 'test', color: 'white' }],
	}));
	const placement = Object.assign(Object.create(GridspacePlacementService.prototype), {
		peer: { origin, peerOrigin }, config: { gridspace: { timelineEnabled: true }, multiNote: { enabled: true } },
		db: { getRepository: () => ({ findBy }) }, call: lookup, lookupViewer: async () => ({ viewerActorUri: origin + '/users/viewer' }),
		blockedOwners: async () => new Set(),
	}) as GridspacePlacementService;
	expect((await placement.dedicatedChannelTargets(['90'], 'channel', viewer, '')).get('90')).toMatchObject([{ origin: peerOrigin, state: 'active' }]);
	expect((await placement.dedicatedChannelTargets(['90'], 'channel', viewer, 'linked')).size).toBe(0);
	expect(findBy).toHaveBeenCalledWith(expect.objectContaining({ peerOrigin, channelId: 'channel', state: 'active', includeDefault: false }));
	lookup.mockRejectedValueOnce(new Error('offline'));
	await expect(placement.dedicatedChannelTargets(['90'], 'channel', viewer, '')).rejects.toMatchObject({ code: 'CHANNEL_UNAVAILABLE' });
});

test('local channel-only originals and replies page alongside peer notes and validate against live grants', async () => {
	const runner = db.createQueryRunner();
	await runner.connect();
	await runner.startTransaction();
	try {
		await runner.query('CREATE TEMP TABLE gridspace_placement_target ("noteId" text, "peerOrigin" text, "channelId" text, state text, "includeDefault" boolean) ON COMMIT DROP');
		await runner.query('CREATE TEMP TABLE note (id text, "threadId" text, "multiNoteRootId" text, "multiNoteKind" text) ON COMMIT DROP');
		await runner.query(`INSERT INTO gridspace_placement_target VALUES
			('99', $1, 'other', 'active', false), ('98', $2, 'channel', 'active', false),
			('97', $1, 'channel', 'removed', false), ('96', $1, 'channel', 'active', true),
			('90', $1, 'channel', 'active', false), ('60', $1, 'channel', 'active', false)`, [peerOrigin, origin]);
		await runner.query("INSERT INTO note VALUES ('95', '90', '90', 'conversation-reply'), ('94', 'other', '90', 'conversation-reply')");
		const hidden = new Set<string>();
		const check = vi.fn(async () => {});
		const targets = vi.fn(async (ids: string[], channelId: string) => new Map(ids.map(id =>
			[id, [{ channelId, origin: peerOrigin, canonicalUri: origin + '/notes/' + id, state: 'active' }]])));
		const service = Object.assign(Object.create(GridspacePrivateService.prototype), {
			db: runner, peer: { origin, peerOrigin, secret: 'test' },
			channelAuth: { isClient: true, destination: async () => ({ credential: {}, peerUserId: 'linked', key: 'scope', check }) },
			links: { json: async (_path: string, input: PrivatePeerRequest) => {
				const match = ['80', '70', '50'].filter(id => (!input.before || id < input.before) && (!input.ids || input.ids.includes(id)));
				const notes = match.slice(0, input.mode === 'validate' ? 100 : input.limit).map(id => wire(id));
				return { notes, head: '80', next: notes.length < match.length ? notes.at(-1)!.id : null,
					scannedThrough: notes.at(-1)?.createdAt ?? null, observedAt: new Date().toISOString() };
			} },
			placements: { enabled: true, dedicatedChannelTargets: targets },
			query: () => ({ andWhere: (_sql: string, params: Record<string, string[]>) => Object.values(params)[0] }),
			search: { read: async (ids: string[]) => ids.filter(id => !hidden.has(id)).map(id => ({ id, localOnly: true, includeDefault: false,
				...(id === '95' ? { multiNoteKind: 'conversation-reply', multiNoteRootId: '90', threadId: '90' } : { multiNoteKind: 'root' }) })) },
			ids: { parse: (id: string) => ({ date: new Date(at(id)) }) },
			extendedReactions: { show: async () => [] }, pack: async ({ id }: { id: string }) => wire(id, origin),
		}) as GridspacePrivateService;
		const input = { mode: 'channel', channelId: 'channel' } as const;
		const first = await service.notes(viewer, input, 2);
		expect(first.notes.map(n => n.id)).toEqual(['95', '90']);
		expect(first.notes[0]).toMatchObject({ origin, channelPlacements: [{ origin: peerOrigin, channelId: 'channel', state: 'active', canonicalUri: origin + '/notes/95' }] });
		expect(first.notes[0]).not.toHaveProperty('filterActors');
		const second = await service.notes(viewer, input, 2, first.cursor!);
		expect(second.notes.map(n => n.id)).toEqual(['80', '70']);
		const third = await service.notes(viewer, input, 2, second.cursor!);
		expect(third.notes.map(n => n.id)).toEqual(['60', '50']);
		expect(third.cursor).toBeNull();
		await expect(service.notes(viewer, { ...input, channelId: 'other' }, 2, first.cursor!)).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
		const validate = async () => (await service.notes(viewer, { ...input, mode: 'validate', contextMode: 'channel', ids: ['95', '90', '70', '99', '96'] }, 10)).notes.map(n => n.id);
		expect(await validate()).toEqual(['95', '90', '70']);
		targets.mockResolvedValueOnce(new Map());
		expect(await validate()).toEqual(['70']);
		targets.mockResolvedValueOnce(new Map([['90', [{ channelId: 'other', origin: peerOrigin, canonicalUri: origin + '/notes/90', state: 'active' }]]]));
		expect(await validate()).toEqual(['70']);
		expect((await service.notes(viewer, { ...input, withReplies: false }, 2)).notes.map(n => n.id)).toEqual(['90', '80']);
		targets.mockImplementationOnce(async () => {
			hidden.add('90');
			return new Map([['90', [{ channelId: 'channel', origin: peerOrigin, canonicalUri: origin + '/notes/90', state: 'active' }]]]);
		});
		expect(await validate()).toEqual(['70']);
		hidden.clear();
		await runner.query("UPDATE gridspace_placement_target SET state = 'removed' WHERE \"noteId\" = '90'");
		expect(await validate()).toEqual(['70']);
		check.mockRejectedValueOnce(new Error('revoked'));
		await expect(validate()).rejects.toThrow('revoked');
	} finally {
		await runner.rollbackTransaction();
		await runner.release();
	}
});
