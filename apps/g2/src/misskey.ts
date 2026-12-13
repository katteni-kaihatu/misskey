/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const ORIGIN = 'https://misskey.grid-space.io';

export type ApiUser = { username: string; name: string | null; avatarUrl: string | null };
export type ApiFile = { type: string; url: string; thumbnailUrl: string | null; isSensitive: boolean };
export type ApiNote = {
	id: string;
	createdAt: string;
	user: ApiUser;
	text: string | null;
	cw: string | null;
	files?: ApiFile[];
	renote?: ApiNote | null;
	reactions?: Record<string, number>;
};

export type ViewNote = {
	id: string;
	/** 本文とリアクションの持ち主。純粋なリノートではリノート元の ID になる。 */
	sourceId: string;
	name: string;
	username: string;
	avatarUrl: string | null;
	createdAt: number;
	renotedBy: string | null;
	body: string;
	reactions: { key: string; count: number }[];
	images: ViewImage[];
};

export type ViewImage = { url: string; sensitive: boolean };

/**
 * 添付画像の URL。実体はオブジェクトストレージ(別オリジン、CORS なし)にあるので、
 * メディアプロキシを通して同じオリジンから縮小版を取る。
 */
function imageUrl(file: ApiFile): string {
	return `${ORIGIN}/proxy/image.webp?url=${encodeURIComponent(file.thumbnailUrl ?? file.url)}&static=1`;
}

export type TimelineKind = 'local' | 'hybrid' | 'home';
const ENDPOINTS: Record<TimelineKind, string> = { local: 'notes/local-timeline', hybrid: 'notes/hybrid-timeline', home: 'notes/timeline' };

/** トークンが無効・権限不足のときに投げる。呼び出し側はログアウト扱いにする。 */
export class AuthError extends Error {}

/** MiAuth の認可ページ。ユーザーがブラウザで開いて許可する。 */
export function miauthUrl(session: string): string {
	const params = new URLSearchParams({ name: 'ぐりすぺ for G2', permission: 'read:account' });
	return `${ORIGIN}/miauth/${session}?${params.toString()}`;
}

/** 許可済みならトークンを返す。未許可なら null。 */
export async function miauthCheck(session: string): Promise<{ token: string; username: string } | null> {
	const res = await fetch(`${ORIGIN}/api/miauth/${session}/check`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: '{}',
	});
	if (!res.ok) return null;
	const body = await res.json() as { ok?: boolean; token?: string; user?: { username: string } };
	if (body.ok !== true || typeof body.token !== 'string') return null;
	return { token: body.token, username: body.user?.username ?? '' };
}

export async function fetchTimeline(kind: TimelineKind, token: string | null, limit = 20): Promise<ViewNote[]> {
	const res = await fetch(`${ORIGIN}/api/${ENDPOINTS[kind]}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(token ? { limit, i: token } : { limit }),
	});
	if (res.status === 401 || res.status === 403) throw new AuthError(`timeline ${res.status}`);
	if (!res.ok) throw new Error(`timeline ${res.status}`);
	const notes = await res.json() as ApiNote[];
	return notes.map(toView);
}

/**
 * 1 人が 2 個目以降に付けたリアクションと、相手サーバー側のリアクションを含む集計を取る。
 * タイムラインの `reactions` は 1 個目だけの集計なので、表示にはこちらを使う。
 */
export async function fetchReactions(noteIds: string[], token: string | null): Promise<Map<string, ViewNote['reactions']>> {
	const result = new Map<string, ViewNote['reactions']>();
	for (let offset = 0; offset < noteIds.length; offset += 100) {
		const batch = noteIds.slice(offset, offset + 100);
		const res = await fetch(`${ORIGIN}/api/notes/extended-reactions/show`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(token ? { noteIds: batch, i: token } : { noteIds: batch }),
		});
		if (!res.ok) throw new Error(`reactions ${res.status}`);
		const states = await res.json() as { noteId: string; reactions: Record<string, number> }[];
		for (const state of states) result.set(state.noteId, sortReactions(state.reactions));
	}
	return result;
}

function sortReactions(reactions: Record<string, number>): ViewNote['reactions'] {
	return Object.entries(reactions)
		.filter(([, count]) => count > 0)
		.map(([key, count]) => ({ key, count }))
		.sort((a, b) => b.count - a.count);
}

/**
 * タイムラインのストリーミングに接続する。切断は onClose で知らせ、再接続は呼び出し側が行う。
 * close() で切断する(そのときは onClose を呼ばない)。
 * watch() に渡した ID のノートは、リアクションや削除が onUpdate に届く。
 */
export type StreamHandle = { close: () => void; watch: (ids: string[]) => void };
export type NoteUpdate = { id: string; type: string };

export function openStream(kind: TimelineKind, token: string | null, handlers: { onOpen: () => void; onNote: (note: ViewNote) => void; onUpdate: (update: NoteUpdate) => void; onClose: () => void }): StreamHandle {
	const base = ORIGIN.replace(/^http/, 'ws') + '/streaming';
	const ws = new WebSocket(token ? `${base}?i=${encodeURIComponent(token)}` : base);
	let closedByUs = false;
	let wanted = new Set<string>();
	const watching = new Set<string>();
	// 購読の差分だけを送る。接続前に頼まれた分は、接続時にまとめて送る
	const syncWatch = (): void => {
		if (ws.readyState !== WebSocket.OPEN) return;
		for (const id of watching) {
			if (wanted.has(id)) continue;
			ws.send(JSON.stringify({ type: 'un', body: { id } }));
			watching.delete(id);
		}
		for (const id of wanted) {
			if (watching.has(id)) continue;
			ws.send(JSON.stringify({ type: 's', body: { id } }));
			watching.add(id);
		}
	};
	ws.addEventListener('open', () => {
		ws.send(JSON.stringify({ type: 'connect', body: { channel: `${kind}Timeline`, id: 'tl', params: {} } }));
		syncWatch();
		handlers.onOpen();
	});
	ws.addEventListener('message', (ev) => {
		if (typeof ev.data !== 'string') return;
		try {
			const msg = JSON.parse(ev.data) as { type?: string; body?: { id?: string; type?: string; body?: ApiNote } };
			if (msg.type === 'noteUpdated' && typeof msg.body?.id === 'string' && typeof msg.body.type === 'string') {
				handlers.onUpdate({ id: msg.body.id, type: msg.body.type });
				return;
			}
			if (msg.type === 'channel' && msg.body?.id === 'tl' && msg.body.type === 'note' && msg.body.body != null) {
				handlers.onNote(toView(msg.body.body));
			}
		} catch { /* 壊れたメッセージは捨てる */ }
	});
	ws.addEventListener('close', () => {
		if (!closedByUs) handlers.onClose();
	});
	return {
		close: () => {
			closedByUs = true;
			ws.close();
		},
		watch: (ids) => {
			wanted = new Set(ids);
			syncWatch();
		},
	};
}

function toView(note: ApiNote): ViewNote {
	const pureRenote = note.renote != null && note.text == null && (note.files?.length ?? 0) === 0;
	const src = pureRenote ? note.renote! : note;
	let body = src.cw != null ? `[CW] ${src.cw}` : (src.text ?? '');
	const files = src.files ?? [];
	const imageFiles = files.filter((f) => f.type.startsWith('image/'));
	const otherCount = files.length - imageFiles.length;
	if (imageFiles.length > 0) body += `${body ? ' ' : ''}[画像×${imageFiles.length}]`;
	if (otherCount > 0) body += `${body ? ' ' : ''}[ファイル×${otherCount}]`;
	if (!pureRenote && note.renote != null) body += ' [引用]';
	const reactions = sortReactions(src.reactions ?? {});
	return {
		id: note.id,
		sourceId: src.id,
		name: src.user.name ?? src.user.username,
		username: src.user.username,
		avatarUrl: src.user.avatarUrl,
		createdAt: Date.parse(src.createdAt),
		renotedBy: pureRenote ? (note.user.name ?? note.user.username) : null,
		body: body.replace(/\s*\n\s*/g, ' '),
		reactions,
		images: imageFiles.map((f) => ({ url: imageUrl(f), sensitive: f.isSensitive })),
	};
}

/** `:name:` / `:name@host:` / `:name@.:` を絵文字画像の URL にする。 */
export function emojiUrl(code: string): string {
	const name = code.replace(/^:|:$/g, '').replace(/@\.$/, '');
	return `${ORIGIN}/emoji/${encodeURIComponent(name).replace('%40', '@')}.webp?static=1`;
}

export function avatarUrl(url: string | null): string | null {
	if (url == null) return null;
	return url + (url.includes('?') ? '&' : '?') + 'static=1';
}
