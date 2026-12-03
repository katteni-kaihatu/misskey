/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Test, type TestingModule } from '@nestjs/testing';
import type { DataSource } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { CoreModule } from '@/core/CoreModule.js';
import { GlobalModule } from '@/GlobalModule.js';
import { SignupService } from '@/core/SignupService.js';
import { NoteCreateService } from '@/core/NoteCreateService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { GridspaceQuoteService } from '@/core/gridspace/GridspaceQuoteService.js';
import { GridspaceLinkError } from '@/core/gridspace/GridspaceLinkService.js';
import { MiNote } from '@/models/Note.js';
import { MiNoteDraft } from '@/models/NoteDraft.js';
import type { MiLocalUser } from '@/models/User.js';
import { PostScheduledNoteProcessorService } from '@/queue/processors/PostScheduledNoteProcessorService.js';
import { NotificationService } from '@/core/NotificationService.js';
import type { QueueLoggerService } from '@/queue/QueueLoggerService.js';
import Create from '@/server/api/endpoints/notes/create.js';
import { allSettled } from '@/misc/promise-tracker.js';
import { IdService } from '@/core/IdService.js';
import { UserWebhookService } from '@/core/UserWebhookService.js';
import { QueryService } from '@/core/QueryService.js';
import { MiChannel } from '@/models/Channel.js';
import type { Config } from '@/config.js';

describe('channel quote persistence', () => {
	let app: TestingModule, db: DataSource, user: MiLocalUser, sourceUser: MiLocalUser, endpoint: Create;
	const reference = 'https://g.example/gridspace/private?noteId=source&channelId=channel';
	const check = vi.fn<() => Promise<void>>();
	const quotes = { prepare: vi.fn(async (_viewer: unknown, value: string): Promise<{ url: string; check: typeof check; placement?: boolean }> => ({ url: value, check })) };
	beforeAll(async () => {
		app = await Test.createTestingModule({ imports: [GlobalModule, CoreModule] })
			.overrideProvider(GridspaceQuoteService).useValue(quotes)
			.overrideProvider(UserWebhookService).useValue({ enqueueUserWebhook: vi.fn().mockResolvedValue(undefined) })
			.compile();
		await app.init();
		db = app.get(DI.db);
		user = (await app.get(SignupService).signup({ username: `quote${Date.now()}` })).account as MiLocalUser;
		sourceUser = (await app.get(SignupService).signup({ username: `qs${Date.now()}` })).account as MiLocalUser;
		endpoint = new Create(app.get(NoteEntityService), app.get(NoteCreateService), quotes as unknown as GridspaceQuoteService);
	}, 60000);
	beforeEach(() => {
		check.mockReset(); check.mockResolvedValue();
		quotes.prepare.mockReset(); quotes.prepare.mockImplementation(async (_viewer, value) => ({ url: value, check }));
	});
	afterAll(async () => { await app?.get(NoteCreateService).dispose(); await allSettled(); await app?.close(); });

	test('normal create persists only the reference and forces local-only even if false was requested', async () => {
		const result = await endpoint.exec({ text: 'channel-quote-saved', gridspaceQuote: reference, localOnly: false }, user, null);
		const saved = await db.getRepository(MiNote).findOneByOrFail({ id: result.createdNote.id });
		expect(saved).toMatchObject({ userId: user.id, text: 'channel-quote-saved', gridspaceQuote: reference, localOnly: true, renoteId: null });
		expect(check).toHaveBeenCalledOnce();
	});

	test('local channel quotes notify the original author through legacy and multi-note paths', async () => {
		const channel = await db.getRepository(MiChannel).save({ id: app.get(IdService).gen(), userId: user.id, name: 'Quote notifications', description: null });
		const source = await endpoint.exec({ text: 'source for notifications', includeDefault: true, channelIds: [channel.id], clientRequestId: randomUUID() }, sourceUser, null);
		const origin = app.get<Config>(DI.config).url;
		const placementReference = `${origin}/notes/${source.createdNote.id}?${new URLSearchParams({ gridspaceChannelOrigin: origin, gridspaceChannelId: channel.id })}`;
		quotes.prepare.mockResolvedValue({ url: placementReference, check, placement: true });
		const legacy = await endpoint.exec({ text: 'legacy reference quote', channelId: channel.id, gridspaceQuote: placementReference }, user, null);
		const placed = await endpoint.exec({ text: 'multi-note reference quote', includeDefault: false, channelIds: [channel.id], clientRequestId: randomUUID(), gridspaceQuote: placementReference }, user, null);
		const native = await endpoint.exec({ text: 'multi-note native quote', includeDefault: true, channelIds: [channel.id], clientRequestId: randomUUID(), renoteId: source.createdNote.id, localOnly: true }, user, null);
		const pure = await endpoint.exec({ channelId: channel.id, gridspaceQuote: placementReference }, user, null);
		const ids = [legacy, placed, native].map(result => result.createdNote.id);
		const notifications = app.get(NotificationService);
		await vi.waitFor(async () => {
			const rows = await notifications.getNotifications(sourceUser.id, { limit: 30 });
			for (const id of ids) expect(rows.filter(row => row.type === 'quote' && row.noteId === id)).toHaveLength(1);
			expect(rows.filter(row => row.type === 'renote' && row.noteId === pure.createdNote.id && row.targetNoteId === source.createdNote.id)).toHaveLength(1);
		}, { timeout: 10000 });
	});

	test('reference-only renotes pass the actual validator and retain the G author in a G channel', async () => {
		const channel = await db.getRepository(MiChannel).save({ id: app.get(IdService).gen(), userId: user.id, name: 'Quote test', description: null });
		const result = await endpoint.exec({ gridspaceQuote: reference, channelId: channel.id, localOnly: false }, user, null);
		const saved = await db.getRepository(MiNote).findOneByOrFail({ id: result.createdNote.id });
		expect(saved).toMatchObject({ userId: user.id, text: null, gridspaceQuote: reference, channelId: channel.id, localOnly: true });
		await expect(endpoint.exec({}, user, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
	});

	test('renote-mute predicates cannot override an earlier note visibility restriction', async () => {
		const query = db.getRepository(MiNote).createQueryBuilder('note').where('note.id = :absentId', { absentId: 'absent' });
		app.get(QueryService).generateMutedUserRenotesQueryForNotes(query, { id: user.id });
		expect(await query.getCount()).toBe(0);
	});

	test('revocation during preparation prevents the actual note insert', async () => {
		check.mockRejectedValue(new GridspaceLinkError('ACTION_REJECTED'));
		await expect(endpoint.exec({ text: 'channel-quote-revoked', gridspaceQuote: reference }, user, null)).rejects.toMatchObject({ code: 'CANNOT_RENOTE_OUTSIDE_OF_CHANNEL' });
		expect(await db.getRepository(MiNote).countBy({ userId: user.id, text: 'channel-quote-revoked' })).toBe(0);
	});

	test('a scheduled quote rechecks permission when it runs and keeps the failed draft', async () => {
		const repo = db.getRepository(MiNoteDraft);
		const draft = await repo.save(repo.create({ id: app.get(IdService).gen(), userId: user.id, text: 'channel-quote-scheduled', gridspaceQuote: reference, visibility: 'public', localOnly: false, fileIds: [], visibleUserIds: [], hasPoll: false, pollMultiple: false, pollChoices: [], isActuallyScheduled: true, scheduledAt: new Date() }));
		const notification = { createNotification: vi.fn() };
		const logger = { logger: { createSubLogger: () => ({}) } };
		const processor = new PostScheduledNoteProcessorService(repo, app.get(NoteCreateService), notification as unknown as NotificationService, logger as unknown as QueueLoggerService, quotes as unknown as GridspaceQuoteService);
		check.mockRejectedValue(new GridspaceLinkError('ACTION_REJECTED'));
		await processor.process({ data: { noteDraftId: draft.id } } as Parameters<typeof processor.process>[0]);
		expect(quotes.prepare).toHaveBeenCalledOnce();
		expect(check).toHaveBeenCalledOnce();
		expect(await db.getRepository(MiNote).countBy({ userId: user.id, text: 'channel-quote-scheduled' })).toBe(0);
		expect(await repo.existsBy({ id: draft.id })).toBe(true);
		expect(notification.createNotification).toHaveBeenCalledWith(user.id, 'scheduledNotePostFailed', { noteDraftId: draft.id });
	});
});
