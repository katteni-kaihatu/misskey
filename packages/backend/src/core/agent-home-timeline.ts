/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { deniedBotNotes } from './bot-note-privacy.js';
import type { MiAgent } from '@/models/Agent.js';
import type { EntityManager } from 'typeorm';
import { MiFollowing } from '@/models/Following.js';
import { MiNote } from '@/models/Note.js';
import type { MiUser } from '@/models/User.js';
import { MiUserProfile } from '@/models/UserProfile.js';
import { checkWordMute } from '@/misc/check-word-mute.js';
import { activeChannelIdsQuery, defaultNoteCondition } from '@/misc/note-distribution.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import type { IdService } from './IdService.js';
import type { QueryService } from './QueryService.js';

// A bounded subset of home. Resolve current follows and mutes on each call,
// without reading packed notes, marking the owner active or exposing nested data.
export async function readHomeTimeline(manager: EntityManager, filters: QueryService, ids: IdService, owner: MiUser, agent: MiAgent, host: string) {
	// This transaction also holds the grant lock needed for revocation.
	await manager.query("SET LOCAL statement_timeout = '3s'");
	const profile = await manager.findOneOrFail(MiUserProfile, {
		where: { userId: owner.id }, select: { mutedWords: true, hardMutedWords: true },
	});
	const words = [...profile.mutedWords, ...profile.hardMutedWords];
	const follows = manager.createQueryBuilder(MiFollowing, 'f').select('f.followeeId').where('f.followerId = :ownerId');
	const query = manager.createQueryBuilder(MiNote, 'note')
		.innerJoin('note.user', 'user')
		.leftJoin('note.reply', 'reply')
		.leftJoin('note.renote', 'renote')
		.leftJoin('reply.user', 'replyUser')
		.leftJoin('renote.user', 'renoteUser')
		.select(['note.id', 'note.userId', 'note.visibility', 'note.text', 'user.id', 'user.username', 'user.host', 'user.makeNotesHiddenBefore', 'user.makeNotesFollowersOnlyBefore'])
		.where('note.id > :since', { since: ids.gen(Date.now() - 24 * 60 * 60 * 1000) })
		.andWhere('note.userId = ANY(ARRAY(' + follows.getQuery() + ' UNION ALL SELECT CAST(:ownerId AS varchar)))', { ownerId: owner.id })
		.andWhere(defaultNoteCondition())
		.andWhere('note.multiNoteKind IS NULL AND note.gridspaceQuote IS NULL')
		.andWhere('NOT EXISTS (' + activeChannelIdsQuery() + ')')
		.andWhere('NOT EXISTS (SELECT 1 FROM gridspace_reply_receipt r WHERE r."userId" = note."userId" AND r."noteId" = note.id)')
		.andWhere('note.channelId IS NULL AND note.replyId IS NULL AND note.renoteId IS NULL')
		.andWhere('note.text IS NOT NULL AND note.cw IS NULL AND user.isDeleted = FALSE')
		.andWhere("note.visibility IN ('public', 'home')")
		.andWhere("note.agentTarget IS NULL AND (note.agent ->> 'id') IS DISTINCT FROM :agentId", { agentId: agent.id });
	filters.generateVisibilityQuery(query, owner);
	filters.generateBaseNoteFilteringQuery(query, owner);
	filters.generateBlockQueryForUsers(query, owner);
	filters.generateMutedNoteThreadQuery(query, owner);

	const notes = [];
	const candidates = await query.orderBy('note.id', 'DESC').limit(20).getMany();
	const denied = await deniedBotNotes(manager, host, agent, candidates.map(n => n.id));
	for (const note of candidates) {
		if (denied.has(note.id)) continue;
		const user = note.user;
		if (!user || !note.text?.trim()) continue;
		const createdAt = ids.parse(note.id).date;
		if (shouldHideNoteByTime(user.makeNotesHiddenBefore, createdAt) || shouldHideNoteByTime(user.makeNotesFollowersOnlyBefore, createdAt)) continue;
		if (await checkWordMute(note, owner, words)) continue;
		const author = '@' + user.username + (user.host ? '@' + user.host : '');
		notes.push({ id: note.id, createdAt: createdAt.toISOString(), author, visibility: note.visibility, text: note.text });
	}
	return { notes };
}
