/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { DataSource, type QueryRunner } from 'typeorm';
import { loadConfig } from '@/config.js';
import { entities } from '@/postgres.js';
import { MiFollowing } from '@/models/Following.js';
import { QueryService } from '@/core/QueryService.js';
import { TimelineReferenceService } from '@/core/gridspace/timeline/TimelineReferenceService.js';
import { channelTimelineCondition, includesDefault, noteListingCondition, type NoteListing } from './note-distribution.js';

const { db: config } = loadConfig();
const db = new DataSource({ type: 'postgres', host: config.host, port: config.port, username: config.user, password: config.pass, database: config.db, entities });
let runner: QueryRunner;

beforeAll(async () => {
	await db.initialize();
	runner = db.createQueryRunner();
	await runner.connect();
	await runner.query(`
		CREATE TEMP TABLE note (id text PRIMARY KEY, uri text UNIQUE, "fileIds" text[] DEFAULT ARRAY[]::text[], "includeDefault" boolean, "multiNoteKind" text, "multiNoteRootId" text, "threadId" text, "channelId" text, "userId" text, "userHost" text, visibility text, "gridspaceShared" boolean, "localOnly" boolean,
			"visibleUserIds" text[] DEFAULT '{}', mentions text[] DEFAULT '{}', "replyUserId" text);
		CREATE TEMP TABLE note_channel_placement ("noteId" text, "channelId" text, state text);
		CREATE TEMP TABLE gridspace_channel_placement ("channelId" text, "canonicalUri" text COLLATE "C", state text, "includeDefault" boolean, id uuid DEFAULT gen_random_uuid());
		CREATE TEMP TABLE channel_placement_pin ("channelId" text, "canonicalUri" text, rank integer);
		CREATE TEMP TABLE gridspace_timeline_state (key text PRIMARY KEY, generation integer DEFAULT 1, "nextSequence" bigint DEFAULT 0, "trimmedThrough" bigint DEFAULT 0);
		CREATE TEMP TABLE gridspace_timeline_change (sequence bigint PRIMARY KEY, kind text, "noteId" text, "canonicalUri" text COLLATE "C", "channelId" text, "channelOrigin" text);
		CREATE TEMP TABLE channel (id text, "isSensitive" boolean);
		CREATE TEMP TABLE channel_following ("followeeId" text, "followerId" text);
		CREATE TEMP TABLE channel_muting ("channelId" text, "userId" text, "expiresAt" timestamptz);
		CREATE TEMP TABLE following ("followeeId" text, "followerId" text);
		INSERT INTO channel VALUES ('a', false), ('b', false);
		INSERT INTO channel_following VALUES ('a', 'viewer'), ('b', 'viewer');
		INSERT INTO channel_muting VALUES ('b', 'viewer', null);
		INSERT INTO following VALUES ('followed', 'viewer');
		INSERT INTO note (id, "includeDefault", "multiNoteKind", "channelId", "userId", visibility) VALUES
			('both', true, 'root', null, 'followed', 'public'),
			('dedicated', false, 'root', null, 'other', 'public'),
			('legacy', null, null, 'a', 'other', 'public'),
			('muted', false, 'root', null, 'viewer', 'public'),
			('old', null, null, null, 'followed', 'public'),
			('placed', true, 'root', null, 'other', 'public'),
			('removed', false, null, 'a', 'viewer', 'public'),
			('reply', false, 'conversation-reply', null, 'viewer', 'public');
		INSERT INTO note_channel_placement VALUES ('both','a','active'), ('both','b','active'),
			('dedicated','a','active'), ('dedicated','b','active'), ('muted','b','active'), ('removed','a','removed'), ('placed','a','active');
	`);
});

afterAll(async () => {
	await runner?.release();
	if (db.isInitialized) await db.destroy();
});

function channelPage(channelId: string, sinceId: string | null = null, untilId: string | null = null) {
	const query = runner.manager.createQueryBuilder().select('note.id', 'id').from('note', 'note');
	return QueryService.prototype.makePaginationQuery(query, sinceId, untilId)
		.andWhere(channelTimelineCondition({ sinceId, untilId }), { channelId });
}

async function notes(list: NoteListing) {
	const rows = await runner.manager.createQueryBuilder().select('note.id', 'id').from('note', 'note')
		.where(...noteListingCondition(list)).orderBy('note.id', 'ASC').getRawMany<{ id: string }>();
	if (list.kind === 'channel') {
		// The fallback must match the fanout predicate for every route, including removed placements.
		expect(await channelPage(list.channelId).orderBy('note.id', 'ASC').getRawMany()).toEqual(rows);
	}
	return rows.map(row => row.id);
}

test('a sparse channel returns five unique notes, then exhausts the older range without scanning unrelated notes', async () => {
	await runner.startTransaction();
	try {
		await runner.query(`
			CREATE INDEX ON note ("channelId", id) WHERE "channelId" IS NOT NULL;
			CREATE INDEX ON note ("threadId");
			INSERT INTO note (id) SELECT 'noise-' || i FROM generate_series(1, 20000) i;
			INSERT INTO note (id, "channelId") SELECT 'sparse-' || i, 'sparse' FROM generate_series(1, 5) i;
			INSERT INTO note_channel_placement VALUES ('sparse-1', 'sparse', 'active');
			UPDATE note SET "channelId" = null WHERE id = 'sparse-5';
			INSERT INTO note_channel_placement VALUES ('sparse-5', 'sparse', 'active');
			ANALYZE note;
		`);
		const ids = async (since: string | null, until: string | null) =>
			(await channelPage('sparse', since, until).limit(30).getRawMany<{ id: string }>()).map(row => row.id);
		expect(await ids(null, null)).toEqual(['sparse-5', 'sparse-4', 'sparse-3', 'sparse-2', 'sparse-1']);
		expect(await ids('sparse-3', null)).toEqual(['sparse-4', 'sparse-5']);
		expect(await ids('sparse-1', 'sparse-4')).toEqual(['sparse-3', 'sparse-2']);
		expect(await ids(null, 'sparse-1')).toEqual([]);
		const [sql, params] = channelPage('sparse', null, 'sparse-1').limit(25).getQueryAndParameters();
		const [result] = await runner.query('EXPLAIN (ANALYZE, FORMAT JSON, TIMING OFF) ' + sql, params);
		// Check work, not duration or the choice of a particular index.
		type Plan = { 'Rows Removed by Filter'?: number; Plans?: Plan[] };
		const discarded = (node: Plan): number =>
			(node['Rows Removed by Filter'] ?? 0) + (node.Plans ?? []).reduce((sum, child) => sum + discarded(child), 0);
		expect(discarded(result['QUERY PLAN'][0].Plan)).toBeLessThan(20000);
	} finally {
		await runner.rollbackTransaction();
	}
});

test('keeps ordinary, channel, home and profile routes separate, including legacy and removed placements', async () => {
	expect(await notes({ kind: 'default' })).toEqual(['both', 'old', 'placed']);
	expect(await notes({ kind: 'channel', channelId: 'a' })).toEqual(['both', 'dedicated', 'legacy', 'placed']);
	expect(await notes({ kind: 'home', viewerId: 'viewer', linkedUserId: null })).toEqual(['both', 'dedicated', 'legacy', 'old', 'placed']);
	expect(await notes({ kind: 'profile', viewerId: 'viewer' })).toEqual(['both', 'dedicated', 'legacy', 'old', 'placed']);
	await runner.query("UPDATE note_channel_placement SET state = 'removed' WHERE \"channelId\" = 'a'");
	expect(await notes({ kind: 'home', viewerId: 'viewer', linkedUserId: null })).toEqual(['both', 'legacy', 'old']);
	expect(await notes({ kind: 'channel', channelId: 'b' })).toEqual(['both', 'dedicated', 'muted']);
});

test('packed notes without new fields retain the old single-channel fallback', () => {
	expect(includesDefault({ channelId: null })).toBe(true);
	expect(includesDefault({ channelId: 'a' })).toBe(false);
	expect(includesDefault({ channelId: null, includeDefault: false })).toBe(false);
	expect(includesDefault({ channelId: null, includeDefault: true, multiNoteKind: 'conversation-reply' })).toBe(false);
});

test('dedicated replies inherit all live root channels only in explicit channel lists', async () => {
	await runner.query(`INSERT INTO note (id, "includeDefault", "multiNoteKind", "multiNoteRootId", "threadId", "userId", visibility) VALUES
		('threadRoot', false, 'root', null, null, 'other', 'public'),
		('threadChild', false, 'conversation-reply', 'threadRoot', 'threadRoot', 'viewer', 'public'),
		('threadNested', false, 'conversation-reply', 'threadRoot', 'threadRoot', 'viewer', 'public'),
		('threadWrong', false, 'conversation-reply', 'threadRoot', 'different', 'viewer', 'public'),
		('mixedRoot', true, 'root', null, null, 'viewer', 'public'),
		('mixedChild', false, 'conversation-reply', 'mixedRoot', 'mixedRoot', 'viewer', 'public')`);
	await runner.query(`INSERT INTO note_channel_placement VALUES ('threadRoot','a','active'), ('threadRoot','b','active'), ('mixedRoot','a','active')`);
	const children = async (list: NoteListing) => (await notes(list)).filter(id => ['threadChild', 'threadNested', 'threadWrong', 'mixedChild'].includes(id));
	expect(await children({ kind: 'channel', channelId: 'a' })).toEqual(['threadChild', 'threadNested']);
	expect(await children({ kind: 'channel', channelId: 'b' })).toEqual(['threadChild', 'threadNested']);
	for (const list of [{ kind: 'default' }, { kind: 'home', viewerId: 'viewer', linkedUserId: null }, { kind: 'profile', viewerId: 'viewer' }] as NoteListing[]) {
		expect(await children(list)).toEqual([]);
	}
	await runner.query("UPDATE note_channel_placement SET state = 'removed' WHERE \"noteId\" = 'threadRoot' AND \"channelId\" = 'a'");
	expect(await children({ kind: 'channel', channelId: 'a' })).toEqual([]);
	expect(await children({ kind: 'channel', channelId: 'b' })).toEqual(['threadChild', 'threadNested']);
	await runner.query("DELETE FROM note WHERE id = 'threadRoot'");
	expect(await children({ kind: 'channel', channelId: 'b' })).toEqual([]);
});

test('inherited channel replies retain their own audience before pagination, including cached IDs', async () => {
	await runner.query(`INSERT INTO note (id, "includeDefault", "multiNoteKind", "multiNoteRootId", "threadId", "userId", visibility, "visibleUserIds") VALUES
		('audienceRoot', false, 'root', null, null, 'parentAuthor', 'public', '{}'),
		('audiencePublic', false, 'conversation-reply', 'audienceRoot', 'audienceRoot', 'replyAuthor', 'public', '{}'),
		('audienceFollowers', false, 'conversation-reply', 'audienceRoot', 'audienceRoot', 'replyAuthor', 'followers', '{}'),
		('audienceSpecified', false, 'conversation-reply', 'audienceRoot', 'audienceRoot', 'replyAuthor', 'specified', '{recipient}')`);
	await runner.query("INSERT INTO note_channel_placement VALUES ('audienceRoot','audience','active')");
	await runner.query("INSERT INTO following VALUES ('replyAuthor','follower')");
	const queries = Object.assign(Object.create(QueryService.prototype), { meta: { ugcVisibilityForVisitor: 'all' }, followingsRepository: runner.manager.getRepository(MiFollowing) }) as QueryService;
	const listed = async (viewer: string | null, cached: boolean) => {
		const query = cached ? runner.manager.createQueryBuilder().select('note.id', 'id').from('note', 'note')
			.where(...noteListingCondition({ kind: 'channel', channelId: 'audience' }))
			.andWhere('note.id IN (:...ids)', { ids: ['audiencePublic', 'audienceFollowers', 'audienceSpecified'] }) : channelPage('audience');
		queries.generateVisibilityQuery(query, viewer ? { id: viewer } : null);
		return (await query.orderBy('note.id').limit(50).getRawMany<{ id: string }>()).map(row => row.id).filter(id => id !== 'audienceRoot');
	};
	for (const cached of [false, true]) {
		expect(await listed(null, cached)).toEqual(['audiencePublic']);
		expect(await listed('unrelated', cached)).toEqual(['audiencePublic']);
		expect(await listed('follower', cached)).toEqual(['audienceFollowers', 'audiencePublic']);
		expect(await listed('recipient', cached)).toEqual(['audiencePublic', 'audienceSpecified']);
		expect(await listed('replyAuthor', cached)).toEqual(['audienceFollowers', 'audiencePublic', 'audienceSpecified']);
	}
});

test('sensitive channel placement keeps the existing profile discovery policy and the independent ordinary route', async () => {
	await runner.query("INSERT INTO channel VALUES ('sensitive', true)");
	await runner.query(`INSERT INTO note (id, "includeDefault", "multiNoteKind", "userId", visibility) VALUES
		('sensitiveOnly', false, 'root', 'author', 'public'), ('sensitiveBoth', true, 'root', 'author', 'public'),
		('sensitiveMixed', false, 'root', 'author', 'public')`);
	await runner.query(`INSERT INTO note_channel_placement VALUES
		('sensitiveOnly', 'sensitive', 'active'), ('sensitiveBoth', 'sensitive', 'active'),
		('sensitiveMixed', 'sensitive', 'active'), ('sensitiveMixed', 'a', 'active')`);
	const listed = async (list: NoteListing) => (await notes(list)).filter(id => id.startsWith('sensitive'));
	expect(await listed({ kind: 'channel', channelId: 'sensitive' })).toEqual(['sensitiveBoth', 'sensitiveMixed', 'sensitiveOnly']);
	expect(await listed({ kind: 'profile', viewerId: 'author' })).toEqual(['sensitiveBoth', 'sensitiveMixed', 'sensitiveOnly']);
	expect(await listed({ kind: 'profile', viewerId: 'viewer' })).toEqual(['sensitiveBoth', 'sensitiveMixed']);
	expect(await listed({ kind: 'default' })).toEqual(['sensitiveBoth']);
});

test('the legacy channel lists only a verified ordinary mirror for a live URI placement', async () => {
	const uri = 'https://peer.example/notes/one';
	const listed = () => notes({ kind: 'channel', channelId: 'remote-target' });
	await runner.query("INSERT INTO gridspace_channel_placement VALUES ('remote-target', $1, 'active', true)", [uri]);
	expect(await listed()).toEqual([]);
	const insert = (id: string, value: string, shared: boolean) => runner.query(
		'INSERT INTO note (id, uri, "includeDefault", "userHost", "gridspaceShared", visibility) VALUES ($1, $2, true, $3, $4, $5)',
		[id, value, 'peer.example', shared, 'public']);
	await insert('alias', uri + '/activity', false);
	expect(await listed()).toEqual([]);
	await runner.query('UPDATE note SET "gridspaceShared" = true WHERE id = $1', ['alias']);
	expect(await listed()).toEqual(['alias']);
	await insert('canonical', uri, true);
	expect(await listed()).toEqual(['canonical']);
	await runner.query('UPDATE gridspace_channel_placement SET "includeDefault" = false');
	expect(await listed()).toEqual([]);
	await runner.query("UPDATE gridspace_channel_placement SET state = 'removed', \"includeDefault\" = true");
	expect(await listed()).toEqual([]);
});

test('projects a placed ordinary mirror in either arrival order without rerunning ordinary note delivery', async () => {
	const cachePlacedMirror = vi.fn().mockResolvedValue(undefined);
	const publishPlacedChannelMirror = vi.fn().mockResolvedValue(undefined);
	const config = { url: 'https://local.example', gridspace: { enabled: true }, perChannelMaxNoteCacheCount: 40 };
	const service = new TimelineReferenceService({ transaction: runner.manager.transaction.bind(runner.manager) } as never, config as never,
		{} as never, { publishPlacedChannelMirror } as never, undefined, undefined, { cachePlacedMirror } as never,
		{ enableFanoutTimeline: true, perUserHomeTimelineCacheMax: 80 } as never);
	const place = (uri: string, channel: string) => runner.query(
		"INSERT INTO gridspace_channel_placement VALUES ($1, $2, 'active', true)", [channel, uri]);
	const mirror = (id: string, uri: string) => runner.query(
		'INSERT INTO note (id, uri, "includeDefault", "userHost", "gridspaceShared", visibility) VALUES ($1, $2, true, $3, true, $4)', [id, uri, 'peer.example', 'public']);
	const first = 'https://peer.example/notes/first';
	const second = 'https://peer.example/notes/second';
	await runner.query("INSERT INTO gridspace_timeline_change VALUES (1,'insert','first',$1,null,null)", [first]);
	await service.projectPlacedMirrors();
	expect(String((await runner.query('SELECT "nextSequence" FROM gridspace_timeline_state WHERE key = $1', ['channel-mirror-projection']))[0].nextSequence)).toBe('1');
	await place(first, 'one');
	await mirror('activity', second + '/activity');
	await runner.query("INSERT INTO gridspace_timeline_change VALUES (2,'place-add',null,$1,'one',$2), (3,'insert','activity',$3,null,null)", [first, config.url, second]);
	await service.projectPlacedMirrors();
	expect(publishPlacedChannelMirror).not.toHaveBeenCalled();
	await mirror('first', first);
	await place(second, 'two');
	await runner.query("INSERT INTO gridspace_timeline_change VALUES (4,'mirror-ready','first',$1,null,null), (5,'place-add',null,$2,'two',$3)", [first, second, config.url]);
	await service.projectPlacedMirrors();
	await mirror('second', second);
	await runner.query("INSERT INTO gridspace_timeline_change VALUES (6,'place-add','activity',$1,'two','https://wrong.example')", [second]);
	await service.projectPlacedMirrors();
	expect(publishPlacedChannelMirror).toHaveBeenCalledTimes(2);
	await runner.query("INSERT INTO gridspace_timeline_change VALUES (7,'place-add','second',$1,'two',$2)", [second, config.url]);
	await service.projectPlacedMirrors();
	await service.projectPlacedMirrors();
	expect(cachePlacedMirror.mock.calls.map(args => args.slice(0, 2))).toEqual([['first', 'one'], ['activity', 'two'], ['second', 'two']]);
	expect(publishPlacedChannelMirror.mock.calls.map(args => args.slice(0, 2))).toEqual([['one', 'first'], ['two', 'activity'], ['two', 'second']]);
});
