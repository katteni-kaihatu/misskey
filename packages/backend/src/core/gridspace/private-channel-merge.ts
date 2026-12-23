/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { HistoryCursor } from './history-protocol.js';
import type { PrivatePage, PrivateWireNote } from './private-protocol.js';

export type ChannelCursor = HistoryCursor & { localDone?: boolean; remoteDone?: boolean };
export type ChannelPage = Pick<PrivatePage, 'notes' | 'next' | 'head' | 'scannedThrough'>;

const sources = ['local', 'remote'] as const;

/** A filtered window can end before the other source's oldest note. Stop at
 * that boundary, even on an empty page. Within a millisecond local sorts first. */
export function mergeChannelPages(state: ChannelCursor, local: ChannelPage, remote: ChannelPage, limit: number) {
	const pages = { local, remote };
	const next = { ...state, localHead: local.head, remoteHead: remote.head };
	const offsets = { local: 0, remote: 0 };
	const notes: PrivateWireNote[] = [];
	let scannedThrough: string | null = null;
	const time = (source: typeof sources[number]) => {
		const page = pages[source];
		const note = page.notes[offsets[source]];
		return note ? Date.parse(note.createdAt) : page.next ? Date.parse(page.scannedThrough!) : -Infinity;
	};
	while (notes.length < limit) {
		const source = time('local') >= time('remote') ? 'local' : 'remote';
		const page = pages[source];
		const note = page.notes[offsets[source]];
		if (!note) {
			if (page.next) scannedThrough = page.scannedThrough;
			break;
		}
		notes.push(note);
		offsets[source]++;
		scannedThrough = note.createdAt;
	}
	for (const source of sources) {
		const page = pages[source];
		const consumed = offsets[source];
		if (consumed === page.notes.length) {
			next[source] = page.next;
			next[`${source}Done`] = !page.next;
		} else if (consumed) {
			next[source] = page.notes[consumed - 1].id;
		}
	}
	return { notes, scannedThrough, cursor: next.localDone && next.remoteDone ? null : next };
}
