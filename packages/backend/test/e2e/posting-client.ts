/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, test } from 'vitest';
import type { entities } from 'misskey-js';
import { MiNoteDraft } from '@/models/NoteDraft.js';
import { api, initTestDb, relativeFetch, signup } from '../utils.js';

describe('Posting client on note details', () => {
	let alice: entities.SignupResponse;
	let bob: entities.SignupResponse;

	beforeAll(async () => {
		alice = await signup({ username: 'clientalice' });
		bob = await signup({ username: 'clientbob' });
	});

	async function postWithPlatform(platform: string, token: string, visibility = 'public') {
		const result = await relativeFetch('api/notes/create', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'X-Misskey-Web-Platform': platform },
			body: JSON.stringify({ i: token, text: 'posted from client', visibility }),
		});
		expect(result.status).toBe(200);
		const { createdNote } = await result.json() as { createdNote: entities.Note };
		expect(createdNote).not.toHaveProperty('postingClient');
		return createdNote.id;
	}

	async function detail(noteId: string, user = alice) {
		const res = await api('notes/show', { noteId }, user);
		expect(res.status).toBe(200);
		return res.body;
	}

	test('only exposes a known web category on detail, including the original of a renote', async () => {
		const noteId = await postWithPlatform('ios', alice.token);
		expect((await detail(noteId, bob)).postingClient).toBe('Web(iOS)');
		const notes = await api('users/notes', { userId: alice.id }, bob);
		expect(notes.body.find(note => note.id === noteId)).toBeDefined();
		expect(notes.body.find(note => note.id === noteId)).not.toHaveProperty('postingClient');
		const renote = await api('notes/create', { renoteId: noteId }, bob);
		expect((await detail(renote.body.createdNote.id)).renote?.postingClient).toBe('Web(iOS)');
	});

	test('hides the client if the viewer cannot read the note', async () => {
		const noteId = await postWithPlatform('pc', alice.token, 'followers');
		expect((await detail(noteId)).postingClient).toBe('Web(PC)');
		const hidden = await detail(noteId, bob);
		expect(hidden.isHidden).toBe(true);
		expect(hidden).not.toHaveProperty('postingClient');
	});

	test('never treats arbitrary headers, old clients or manual token labels as public app names', async () => {
		expect(await detail(await postWithPlatform('my device', alice.token))).not.toHaveProperty('postingClient');
		const old = await api('notes/create', { text: 'no source' }, alice);
		expect(await detail(old.body.createdNote.id)).not.toHaveProperty('postingClient');
		const manual = await api('miauth/gen-token', { session: null, name: 'private label', permission: ['write:notes'] }, alice);
		expect(await detail(await postWithPlatform('mac', manual.body.token))).not.toHaveProperty('postingClient');
	});

	test('uses the MiAuth name over web headers and strips bidi controls', async () => {
		const session = randomUUID();
		const app = await api('miauth/gen-token', { session, name: ' Aria\u202e ', permission: ['write:notes'] }, alice);
		const check = await relativeFetch('api/miauth/' + session + '/check', { method: 'POST' });
		expect(check.status).toBe(200);
		const noteId = await postWithPlatform('android', app.body.token);
		expect((await detail(noteId, bob)).postingClient).toBe('Aria');
	});

	test('remembers the app used to schedule a post, clearing it on cancellation', async () => {
		const session = randomUUID();
		const app = await api('miauth/gen-token', { session, name: 'Miria', permission: ['write:account'] }, alice);
		await relativeFetch('api/miauth/' + session + '/check', { method: 'POST' });
		const result = await api('notes/drafts/create', { text: 'later', scheduledAt: Date.now() + 3600000, isActuallyScheduled: true }, app.body);
		expect(result.status).toBe(200);
		const draftId = result.body.createdDraft.id;
		const db = await initTestDb(true);
		try {
			const drafts = db.getRepository(MiNoteDraft);
			expect((await drafts.findOneByOrFail({ id: draftId })).postingClient).toBe('Miria');
			const updated = await api('notes/drafts/update', { draftId, text: 'later', isActuallyScheduled: false }, alice);
			expect(updated.status).toBe(200);
			expect((await drafts.findOneByOrFail({ id: draftId })).postingClient).toBeNull();
		} finally {
			await db.destroy();
		}
	});
});
