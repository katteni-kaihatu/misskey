/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@fontsource/dotgothic16';
import {
	CreateStartUpPageContainer,
	ImageContainerProperty,
	ImageRawDataUpdate,
	OsEventTypeList,
	RebuildPageContainer,
	TextContainerProperty,
	waitForEvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk';
import { AuthError, fetchReactions, fetchTimeline, miauthCheck, miauthUrl, openStream } from './misskey.js';
import type { NoteUpdate, StreamHandle, TimelineKind, ViewNote } from './misskey.js';
import { H, W, ensureFont, renderFocus, renderImage, renderList, tileHash, toTiles } from './render.js';

const TILE_NAMES = ['tile-tl', 'tile-tr', 'tile-bl', 'tile-br'];
const POLL_MS = 15000;
const MAX_NOTES = 100;
const RECONNECT_MS = 5000;
// 新着やリアクションでの描き直しは、この間隔にまとめる(グラスへの転送が 1 回 0.2〜0.75 秒かかるため)
const STREAM_DRAW_MS = 3000;
const AUTH_POLL_MS = 2000;
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;
const KEY_TOKEN = 'gs.token';
const KEY_USER = 'gs.username';
const KEY_KIND = 'gs.kind';
const KEY_SESSION = 'gs.miauthSession';
const TITLES: Record<TimelineKind, string> = { local: 'LTL', hybrid: 'ソーシャル', home: 'ホーム' };
// 長押しで切り替える順。LTL 以外はログインが要る
const KINDS: TimelineKind[] = ['local', 'hybrid', 'home'];

const preview = document.getElementById('preview') as HTMLCanvasElement;
const logEl = document.getElementById('log') as HTMLPreElement;
const work = document.createElement('canvas');
work.width = W;
work.height = H;
const ctx = work.getContext('2d', { willReadFrequently: true })!;

// host は Even アプリとの接続。bridge はグラスのページ作成まで成功したときだけ入る。
let host: EvenAppBridge | null = null;
let bridge: EvenAppBridge | null = null;
let token: string | null = null;
let username = '';
let kind: TimelineKind = 'local';
let authTimer: ReturnType<typeof setInterval> | null = null;
let stream: StreamHandle | null = null;
let lastStreamDraw = 0;
const dirtyReactions = new Set<string>();
let reactionTimer: ReturnType<typeof setTimeout> | null = null;
let streamDrawTimer: ReturnType<typeof setTimeout> | null = null;
let streamLive = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let notes: ViewNote[] = [];
let selected = 0;
let focus = false;
// フォーカス表示からさらに画像を全画面で見ているときの、画像の番号
let imageIndex: number | null = null;
let imageRevealed = false;
let sentHashes: (number | null)[] = [null, null, null, null];
let drawing = false;
let pending = false;

// Even アプリ内では WebView の localStorage が消えることがあるため、SDK の保存領域を優先する
async function loadValue(key: string): Promise<string> {
	if (host) {
		try {
			// Even アプリの外(ブラウザでの確認時)は応答が来ないので、待ちすぎない
			const value = await Promise.race([
				host.getLocalStorage(key),
				new Promise<string>((resolve) => setTimeout(() => resolve(''), 1000)),
			]);
			if (value) return value;
		} catch { /* 下の localStorage に落とす */ }
	}
	return window.localStorage.getItem(key) ?? '';
}

async function saveValue(key: string, value: string): Promise<void> {
	window.localStorage.setItem(key, value);
	if (host) {
		try {
			await host.setLocalStorage(key, value);
		} catch (err) {
			log(`保存に失敗: ${String(err)}`);
		}
	}
}

function log(message: string): void {
	console.log(`[g2] ${message}`);
	logEl.textContent = `${new Date().toLocaleTimeString()} ${message}\n${logEl.textContent ?? ''}`.slice(0, 4000);
}

async function pngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
	const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => b ? resolve(b) : reject(new Error('toBlob failed')), 'image/png'));
	return new Uint8Array(await blob.arrayBuffer());
}

function showPreview(): void {
	const pctx = preview.getContext('2d')!;
	const data = ctx.getImageData(0, 0, W, H);
	for (let i = 0; i < data.data.length; i += 4) {
		const v = data.data[i];
		data.data[i] = v * 0.3;
		data.data[i + 1] = v;
		data.data[i + 2] = v * 0.53;
	}
	pctx.putImageData(data, 0, 0);
}

async function draw(): Promise<void> {
	if (drawing) {
		pending = true;
		return;
	}
	drawing = true;
	try {
		const t0 = performance.now();
		await ensureFont(notes.slice(selected, selected + 6).map((n) => n.name + n.body + (n.renotedBy ?? '') + n.username).join(''));
		if (focus && imageIndex != null && notes[selected]?.images[imageIndex] != null) await renderImage(ctx, notes[selected], imageIndex, imageRevealed);
		else if (focus) await renderFocus(ctx, notes, selected, TITLES[kind]);
		else await renderList(ctx, notes, selected, TITLES[kind]);
		const { gray, tiles } = toTiles(ctx);
		const t1 = performance.now();
		showPreview();

		let sent = 0;
		let bytes = 0;
		if (bridge) {
			for (let t = 0; t < 4; t++) {
				const hash = tileHash(gray, t);
				if (sentHashes[t] === hash) continue;
				const data = await pngBytes(tiles[t]);
				const result = await bridge.updateImageRawData(new ImageRawDataUpdate({ containerID: t + 2, containerName: TILE_NAMES[t], imageData: data }));
				if (String(result) !== 'success') {
					log(`tile ${t} failed: ${String(result)}`);
					continue;
				}
				sentHashes[t] = hash;
				sent++;
				bytes += data.length;
			}
		}
		const t2 = performance.now();
		log(`draw ${focus ? 'focus' : 'list'} sel=${selected} render=${(t1 - t0).toFixed(0)}ms send=${(t2 - t1).toFixed(0)}ms tiles=${sent}/4 png=${bytes}B`);
	} catch (err) {
		log(`draw error: ${String(err)}`);
	} finally {
		drawing = false;
		if (pending) {
			pending = false;
			void draw();
		}
	}
}

async function reload(): Promise<void> {
	try {
		const selectedId = notes[selected]?.id;
		const requested = kind;
		// LTL もトークン付きで取る。未ログインの訪問者には相手サーバーの共有ノートが返らないため
		const fetched = await fetchTimeline(requested, token);
		if (requested !== kind) return;
		notes = fetched;
		watchNotes();
		queueReactions(notes.map((n) => n.sourceId));
		// 一覧の先頭にいるときは先頭のまま(新着が流れ込む)。それ以外は読んでいたノートを追う
		const keep = following() ? 0 : notes.findIndex((n) => n.id === selectedId);
		selected = keep >= 0 ? keep : 0;
		log(`timeline ${TITLES[kind]} ${notes.length} notes`);
	} catch (err) {
		if (err instanceof AuthError && token != null) {
			log('トークンが無効です。ログアウトして LTL に戻します');
			await logout();
			return;
		}
		log(`timeline error: ${String(err)}`);
	}
	await draw();
}

/** 一覧の先頭を見ている間は、新着をそのまま流し込む。 */
function following(): boolean {
	return selected === 0 && !focus;
}

function onStreamNote(note: ViewNote): void {
	if (notes.some((n) => n.id === note.id)) return;
	const follow = following() || notes.length === 0;
	notes = [note, ...notes].slice(0, MAX_NOTES);
	if (!follow) selected = Math.min(selected + 1, notes.length - 1);
	watchNotes();
	if (note.reactions.length > 0) queueReactions([note.sourceId]);
	scheduleDraw();
}

function watchNotes(): void {
	stream?.watch(notes.map((n) => n.sourceId));
}

/** ストリーミング起因の描き直し。操作による描き直しは待たせず draw() を直接呼ぶ。 */
function scheduleDraw(): void {
	if (streamDrawTimer != null) return;
	const wait = Math.max(0, lastStreamDraw + STREAM_DRAW_MS - Date.now());
	streamDrawTimer = setTimeout(() => {
		streamDrawTimer = null;
		lastStreamDraw = Date.now();
		void draw();
	}, wait);
}

function onNoteUpdate(update: NoteUpdate): void {
	if (update.type === 'deleted') {
		const before = notes.length;
		const selectedId = notes[selected]?.id;
		notes = notes.filter((n) => n.id !== update.id && n.sourceId !== update.id);
		if (notes.length === before) return;
		const keep = notes.findIndex((n) => n.id === selectedId);
		selected = keep >= 0 ? keep : Math.min(selected, Math.max(0, notes.length - 1));
		watchNotes();
		scheduleDraw();
		return;
	}
	// 増減を手元で数えず、集計を取り直す。2 個目以降のリアクションは通常の集計に入らないため
	if (update.type === 'reacted' || update.type === 'unreacted' || update.type === 'extendedReactionUpdated') {
		queueReactions([update.id]);
	}
}

/** リアクションの集計を取り直す対象をためて、STREAM_DRAW_MS ごとにまとめて取る。 */
function queueReactions(ids: string[]): void {
	for (const id of ids) dirtyReactions.add(id);
	if (reactionTimer != null || dirtyReactions.size === 0) return;
	reactionTimer = setTimeout(() => {
		reactionTimer = null;
		const targets = [...dirtyReactions];
		dirtyReactions.clear();
		fetchReactions(targets, token).then((states) => {
			let changed = false;
			for (const note of notes) {
				const next = states.get(note.sourceId);
				if (next == null || JSON.stringify(next) === JSON.stringify(note.reactions)) continue;
				note.reactions = next;
				changed = true;
			}
			if (changed) scheduleDraw();
		}).catch((err: unknown) => {
			log(`reactions error: ${String(err)}`);
		});
	}, STREAM_DRAW_MS);
}

function startStream(): void {
	stream?.close();
	if (reconnectTimer != null) clearTimeout(reconnectTimer);
	reconnectTimer = null;
	streamLive = false;
	const requested = kind;
	stream = openStream(requested, token, {
		onOpen: () => {
			streamLive = true;
			log(`streaming ${TITLES[requested]} 接続`);
			// 切れていた間の分を取り直す
			void reload();
		},
		onNote: onStreamNote,
		onUpdate: onNoteUpdate,
		onClose: () => {
			streamLive = false;
			log('streaming 切断。再接続します');
			reconnectTimer = setTimeout(startStream, RECONNECT_MS);
		},
	});
}

function syncAccountUi(): void {
	const el = (id: string) => document.getElementById(id)!;
	el('account-status').textContent = token ? `@${username} でログイン中` : '未ログイン(LTLのみ表示できます)';
	el('login').hidden = token != null || authTimer != null;
	el('logout').hidden = token == null;
	el('auth-pending').hidden = authTimer == null;
	for (const k of KINDS) {
		const tab = el(`tab-${k}`) as HTMLButtonElement;
		tab.setAttribute('aria-pressed', String(kind === k));
		tab.disabled = k !== 'local' && token == null;
	}
}

async function setKind(next: TimelineKind): Promise<void> {
	if (next !== 'local' && token == null) {
		log(`${TITLES[next]}はログインが必要です`);
		return;
	}
	if (next === kind) return;
	kind = next;
	notes = [];
	selected = 0;
	focus = false;
	imageIndex = null;
	syncAccountUi();
	await saveValue(KEY_KIND, kind);
	startStream();
	await reload();
}

function stopAuth(): void {
	if (authTimer != null) clearInterval(authTimer);
	authTimer = null;
}

function newSession(): string {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	const b = crypto.getRandomValues(new Uint8Array(16));
	b[6] = (b[6] & 0x0f) | 0x40;
	b[8] = (b[8] & 0x3f) | 0x80;
	const h = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 認可ページをブラウザで開いてもらい、許可されるまで check を繰り返す。 */
function watchAuth(session: string): void {
	stopAuth();
	const url = miauthUrl(session);
	(document.getElementById('auth-link') as HTMLAnchorElement).href = url;
	const startedAt = Date.now();
	let checking = false;
	authTimer = setInterval(() => {
		if (checking) return;
		if (Date.now() - startedAt > AUTH_TIMEOUT_MS) {
			log('ログインが時間切れになりました');
			void cancelAuth();
			return;
		}
		checking = true;
		miauthCheck(session).then(async (result) => {
			if (result == null || authTimer == null) return;
			stopAuth();
			token = result.token;
			username = result.username;
			await saveValue(KEY_TOKEN, token);
			await saveValue(KEY_USER, username);
			await saveValue(KEY_SESSION, '');
			log(`ログインしました: @${username}`);
			syncAccountUi();
			if (kind !== 'local') {
				startStream();
				await reload();
			} else {
				await setKind('hybrid');
			}
		}).catch((err: unknown) => {
			log(`ログイン確認に失敗: ${String(err)}`);
		}).finally(() => {
			checking = false;
		});
	}, AUTH_POLL_MS);
	syncAccountUi();
}

async function startAuth(): Promise<void> {
	const session = newSession();
	await saveValue(KEY_SESSION, session);
	watchAuth(session);
	// WebView が別ウィンドウを開けない場合は、画面のリンクか URL のコピーを使ってもらう
	window.open(miauthUrl(session), '_blank', 'noopener');
}

async function cancelAuth(): Promise<void> {
	stopAuth();
	await saveValue(KEY_SESSION, '');
	syncAccountUi();
}

async function logout(): Promise<void> {
	stopAuth();
	token = null;
	username = '';
	await saveValue(KEY_TOKEN, '');
	await saveValue(KEY_USER, '');
	syncAccountUi();
	if (kind !== 'local') {
		await setKind('local');
	} else {
		startStream();
		await reload();
	}
}

async function restore(): Promise<void> {
	token = (await loadValue(KEY_TOKEN)) || null;
	username = await loadValue(KEY_USER);
	const saved = await loadValue(KEY_KIND) as TimelineKind;
	kind = token != null && KINDS.includes(saved) ? saved : 'local';
	// 認可の途中で WebView が読み直されても、戻ってきたら続きから確認する
	const session = await loadValue(KEY_SESSION);
	if (token == null && session !== '') watchAuth(session);
	syncAccountUi();
}

function move(delta: number): void {
	const next = Math.min(Math.max(0, selected + delta), Math.max(0, notes.length - 1));
	if (next === selected) return;
	selected = next;
	imageIndex = null;
	void draw();
}

/** タップ: 一覧 → フォーカス →(画像があれば 1 枚ずつ全画面)→ 一覧。 */
function onClick(): void {
	const images = notes[selected]?.images ?? [];
	if (!focus) {
		focus = true;
		imageIndex = null;
	} else if (imageIndex == null && images.length > 0) {
		imageIndex = 0;
		imageRevealed = false;
	} else if (imageIndex != null && images[imageIndex]?.sensitive && !imageRevealed) {
		imageRevealed = true;
	} else if (imageIndex != null && imageIndex + 1 < images.length) {
		imageIndex++;
		imageRevealed = false;
	} else {
		focus = false;
		imageIndex = null;
	}
}

function onEvent(type: OsEventTypeList): void {
	switch (type) {
		case OsEventTypeList.SCROLL_BOTTOM_EVENT: move(1); break;
		case OsEventTypeList.SCROLL_TOP_EVENT: move(-1); break;
		case OsEventTypeList.CLICK_EVENT:
			onClick();
			void draw();
			break;
		case OsEventTypeList.DOUBLE_CLICK_EVENT:
			if (imageIndex != null) {
				imageIndex = null;
				void draw();
			} else if (focus) {
				focus = false;
				void draw();
			} else {
				void bridge?.shutDownPageContainer(1);
			}
			break;
		case OsEventTypeList.LONG_PRESS_EVENT:
			// ルートでのダブルタップは終了に使うため、TL の切り替えは長押しに割り当てる
			if (!focus) void setKind(token == null ? 'local' : KINDS[(KINDS.indexOf(kind) + 1) % KINDS.length]);
			break;
		default: break;
	}
}

async function connect(): Promise<void> {
	const found = await Promise.race([
		waitForEvenAppBridge(),
		new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
	]);
	if (found == null) {
		log('bridge なし: プレビューのみで動作');
		return;
	}
	host = found;
	// 入力は全面のテキストコンテナで受け、その上に 288×144 の画像 4 枚を敷く
	const layout = {
		containerTotalNum: 5,
		textObject: [new TextContainerProperty({
			xPosition: 0, yPosition: 0, width: W, height: H,
			containerID: 1, containerName: 'input', content: ' ', isEventCapture: 1,
		})],
		imageObject: TILE_NAMES.map((name, t) => new ImageContainerProperty({
			xPosition: (t % 2) * (W / 2), yPosition: Math.floor(t / 2) * (H / 2), width: W / 2, height: H / 2,
			containerID: t + 2, containerName: name,
		})),
	};
	const result = await found.createStartUpPageContainer(new CreateStartUpPageContainer(layout));
	log(`createStartUpPageContainer => ${String(result)}`);
	if (Number(result) !== 0) {
		// WebView だけ読み直されるとページは残っていて作成が断られるので、作り直す
		const rebuilt = await found.rebuildPageContainer(new RebuildPageContainer(layout));
		log(`rebuildPageContainer => ${String(rebuilt)}`);
		if (!rebuilt) return;
	}
	bridge = found;
	found.onEvenHubEvent((event) => {
		const payload = event.textEvent ?? event.sysEvent;
		if (payload == null) return;
		const type = (payload.eventType ?? OsEventTypeList.CLICK_EVENT) as OsEventTypeList;
		log(`event ${OsEventTypeList[type] ?? type}`);
		onEvent(type);
	});
}

document.getElementById('up')!.addEventListener('click', () => move(-1));
document.getElementById('down')!.addEventListener('click', () => move(1));
document.getElementById('click')!.addEventListener('click', () => onEvent(OsEventTypeList.CLICK_EVENT));
document.getElementById('reload')!.addEventListener('click', () => void reload());

for (const k of KINDS) document.getElementById(`tab-${k}`)!.addEventListener('click', () => void setKind(k));
document.getElementById('login')!.addEventListener('click', () => void startAuth());
document.getElementById('logout')!.addEventListener('click', () => void logout());
document.getElementById('auth-cancel')!.addEventListener('click', () => void cancelAuth());
document.getElementById('auth-copy')!.addEventListener('click', () => {
	const url = (document.getElementById('auth-link') as HTMLAnchorElement).href;
	navigator.clipboard.writeText(url).then(() => log('URL をコピーしました'), () => log(url));
});

await connect();
await restore();
await reload();
startStream();
// ストリーミングが切れている間だけ、ポーリングで補う。時刻表示は毎分描き直す
setInterval(() => {
	if (!streamLive) void reload();
}, POLL_MS);
setInterval(() => void draw(), 60000);
