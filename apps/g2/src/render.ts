/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { avatarUrl, emojiUrl } from './misskey.js';
import type { ViewNote } from './misskey.js';

export const W = 576;
export const H = 288;

const FAMILY = 'DotGothic16';
const BRIGHT = '#ffffff';
const MID = '#aaaaaa';
const DIM = '#555555';
const EMOJI_RE = /:[a-zA-Z0-9_+-]+(?:@[a-zA-Z0-9.-]+)?:/g;

type Sprite = HTMLCanvasElement;
type Item = { kind: 'text'; s: string; w: number } | { kind: 'img'; sprite: Sprite; w: number };

const sprites = new Map<string, Promise<Sprite | null>>();

/**
 * 画像を size px の高さに縮小し、緑単色ディスプレイ向けに輝度へ変換する。
 * 透過は黒 (消灯)、暗い絵柄は持ち上げ、不透明部分には最低輝度を与える。
 */
function loadSprite(url: string, size: number, square: boolean): Promise<Sprite | null> {
	const key = `${size}:${url}`;
	let p = sprites.get(key);
	if (p == null) {
		p = new Promise<Sprite | null>((resolve) => {
			const img = new Image();
			img.crossOrigin = 'anonymous';
			img.onload = () => {
				try {
					resolve(toSprite(img, size, square));
				} catch (err) {
					console.warn('sprite failed', url, String(err));
					resolve(null);
				}
			};
			img.onerror = () => resolve(null);
			img.src = url;
		});
		sprites.set(key, p);
	}
	return p;
}

function toSprite(img: HTMLImageElement, size: number, square: boolean): Sprite {
	const ratio = square ? 1 : Math.min(2, Math.max(0.5, img.naturalWidth / img.naturalHeight));
	const w = Math.max(1, Math.round(size * ratio));
	// 段階的に半分ずつ縮めて、小さいサイズでも輪郭を残す
	let cur: HTMLCanvasElement | HTMLImageElement = img;
	let cw = img.naturalWidth;
	let ch = img.naturalHeight;
	while (ch / 2 >= size * 1.5) {
		cw = Math.max(1, Math.round(cw / 2));
		ch = Math.max(1, Math.round(ch / 2));
		const step = document.createElement('canvas');
		step.width = cw;
		step.height = ch;
		step.getContext('2d')!.drawImage(cur, 0, 0, cw, ch);
		cur = step;
	}
	const out = document.createElement('canvas');
	out.width = w;
	out.height = size;
	const ctx = out.getContext('2d', { willReadFrequently: true })!;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(cur, 0, 0, w, size);
	const data = ctx.getImageData(0, 0, w, size);
	const px = data.data;
	const luma = new Float32Array(w * size);
	let max = 1;
	for (let i = 0; i < luma.length; i++) {
		const a = px[i * 4 + 3] / 255;
		luma[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) * a;
		if (luma[i] > max) max = luma[i];
	}
	const gain = max < 230 ? 230 / max : 1;
	for (let i = 0; i < luma.length; i++) {
		const a = px[i * 4 + 3];
		let v = Math.min(255, luma[i] * gain);
		if (a > 128 && v < 68) v = 68;
		px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
		px[i * 4 + 3] = 255;
	}
	ctx.putImageData(data, 0, 0);
	return out;
}

const photos = new Map<string, Promise<Sprite | null>>();

/**
 * 写真を maxW×maxH に収まるよう縮小し、輝度に変換する。
 * 16 階調しかないので、暗部と明部の端を切り詰めて階調を使い切る。
 */
function loadPhoto(url: string, maxW: number, maxH: number): Promise<Sprite | null> {
	const key = `${maxW}x${maxH}:${url}`;
	let p = photos.get(key);
	if (p == null) {
		p = new Promise<Sprite | null>((resolve) => {
			const img = new Image();
			img.crossOrigin = 'anonymous';
			img.onload = () => {
				try {
					resolve(toPhoto(img, maxW, maxH));
				} catch (err) {
					console.warn('photo failed', url, String(err));
					resolve(null);
				}
			};
			img.onerror = () => resolve(null);
			img.src = url;
		});
		if (photos.size >= 40) photos.delete(photos.keys().next().value!);
		photos.set(key, p);
	}
	return p;
}

function toPhoto(img: HTMLImageElement, maxW: number, maxH: number): Sprite {
	const scale = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
	const w = Math.max(1, Math.round(img.naturalWidth * scale));
	const h = Math.max(1, Math.round(img.naturalHeight * scale));
	const out = document.createElement('canvas');
	out.width = w;
	out.height = h;
	const ctx = out.getContext('2d', { willReadFrequently: true })!;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(img, 0, 0, w, h);
	const data = ctx.getImageData(0, 0, w, h);
	const px = data.data;
	const luma = new Uint8Array(w * h);
	const hist = new Uint32Array(256);
	for (let i = 0; i < luma.length; i++) {
		const a = px[i * 4 + 3] / 255;
		luma[i] = Math.round((0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) * a);
		hist[luma[i]]++;
	}
	// 上下 1% を捨てた範囲を 0〜255 に引き伸ばす
	const cut = luma.length * 0.01;
	let lo = 0;
	let hi = 255;
	for (let acc = 0; lo < 255 && (acc += hist[lo]) < cut; lo++);
	for (let acc = 0; hi > 0 && (acc += hist[hi]) < cut; hi--);
	const range = Math.max(32, hi - lo);
	for (let i = 0; i < luma.length; i++) {
		const v = Math.min(255, Math.max(0, (luma[i] - lo) * 255 / range));
		px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
		px[i * 4 + 3] = 255;
	}
	ctx.putImageData(data, 0, 0);
	return out;
}

function font(size: number): string {
	return `${size}px ${FAMILY}, monospace`;
}

async function tokenize(ctx: CanvasRenderingContext2D, text: string, emojiSize: number): Promise<Item[]> {
	const items: Item[] = [];
	const pushText = (s: string) => {
		for (const ch of s) items.push({ kind: 'text', s: ch, w: ctx.measureText(ch).width });
	};
	let last = 0;
	for (const m of text.matchAll(EMOJI_RE)) {
		pushText(text.slice(last, m.index));
		const sprite = await loadSprite(emojiUrl(m[0]), emojiSize, false);
		if (sprite) items.push({ kind: 'img', sprite, w: sprite.width + 2 });
		else pushText(m[0]);
		last = m.index + m[0].length;
	}
	pushText(text.slice(last));
	return items;
}

function wrap(items: Item[], maxWidth: number, maxLines: number, ellipsisWidth: number): Item[][] {
	const lines: Item[][] = [[]];
	let x = 0;
	for (const item of items) {
		if (x + item.w > maxWidth && lines[lines.length - 1].length > 0) {
			if (lines.length === maxLines) {
				const line = lines[lines.length - 1];
				while (line.length > 0 && x + ellipsisWidth > maxWidth) x -= line.pop()!.w;
				line.push({ kind: 'text', s: '…', w: ellipsisWidth });
				return lines;
			}
			lines.push([]);
			x = 0;
		}
		lines[lines.length - 1].push(item);
		x += item.w;
	}
	return lines;
}

function drawLine(ctx: CanvasRenderingContext2D, line: Item[], x: number, y: number, lineHeight: number): void {
	let run = '';
	let runX = x;
	const flush = () => {
		if (run) ctx.fillText(run, runX, y + lineHeight / 2);
		run = '';
	};
	for (const item of line) {
		if (item.kind === 'text') {
			if (!run) runX = x;
			run += item.s;
		} else {
			flush();
			ctx.drawImage(item.sprite, Math.round(x), Math.round(y + (lineHeight - item.sprite.height) / 2));
		}
		x += item.w;
	}
	flush();
}

function ago(ms: number): string {
	const sec = Math.max(0, (Date.now() - ms) / 1000);
	if (sec < 60) return `${Math.floor(sec)}秒`;
	if (sec < 3600) return `${Math.floor(sec / 60)}分`;
	if (sec < 86400) return `${Math.floor(sec / 3600)}時間`;
	return `${Math.floor(sec / 86400)}日`;
}

async function drawReactions(ctx: CanvasRenderingContext2D, note: ViewNote, x: number, y: number, size: number, max: number): Promise<void> {
	ctx.fillStyle = MID;
	for (const reaction of note.reactions.slice(0, max)) {
		if (reaction.key.startsWith(':')) {
			const sprite = await loadSprite(emojiUrl(reaction.key), size, false);
			if (sprite) {
				ctx.drawImage(sprite, x, y);
				x += sprite.width + 2;
			}
		} else {
			ctx.fillText(reaction.key, x, y + size / 2);
			x += ctx.measureText(reaction.key).width + 2;
		}
		const count = String(reaction.count);
		ctx.fillText(count, x, y + size / 2);
		x += ctx.measureText(count).width + 10;
	}
	if (note.reactions.length > max) ctx.fillText(`+${note.reactions.length - max}`, x, y + size / 2);
}

function header(ctx: CanvasRenderingContext2D, title: string, right: string): void {
	ctx.font = font(16);
	ctx.fillStyle = BRIGHT;
	const w = ctx.measureText(title).width + 12;
	ctx.fillRect(0, 0, w, 19);
	ctx.fillStyle = '#000000';
	ctx.fillText(title, 6, 10);
	ctx.fillStyle = MID;
	ctx.fillText(right, W - ctx.measureText(right).width - 2, 10);
	ctx.fillStyle = DIM;
	ctx.fillRect(0, 20, W, 1);
}

/** C: 一覧。selected を先頭にして、入るだけ描く。 */
export async function renderList(ctx: CanvasRenderingContext2D, notes: ViewNote[], selected: number, title: string): Promise<void> {
	ctx.fillStyle = '#000000';
	ctx.fillRect(0, 0, W, H);
	ctx.textBaseline = 'middle';
	const now = new Date();
	header(ctx, title, `${selected + 1}/${notes.length}  ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);

	const textX = 40;
	const textW = W - textX - 2;
	const lh = 20;
	let y = 24;
	for (let i = selected; i < notes.length; i++) {
		const note = notes[i];
		const isSelected = i === selected;
		ctx.font = font(16);
		const items = await tokenize(ctx, note.body, 18);
		const lines = wrap(items, textW, isSelected ? 4 : 2, 16);
		const hasReactions = note.reactions.length > 0;
		const height = Math.max(36, lh + lines.length * lh + (hasReactions ? lh : 0)) + 5;
		if (y + 24 > H) break;

		const avatarSrc = avatarUrl(note.avatarUrl);
		const avatar = avatarSrc ? await loadSprite(avatarSrc, 32, true) : null;
		if (avatar) ctx.drawImage(avatar, 2, y + 2);
		if (isSelected) {
			ctx.fillStyle = BRIGHT;
			ctx.fillRect(0, y, 1, height - 5);
		}

		ctx.fillStyle = isSelected ? BRIGHT : MID;
		const time = ago(note.createdAt);
		const timeW = ctx.measureText(time).width;
		const nameLine = note.renotedBy ? `${note.name} ⇄${note.renotedBy}` : `${note.name} @${note.username}`;
		const nameItems = wrap(await tokenize(ctx, nameLine, 16), textW - timeW - 8, 1, 16);
		drawLine(ctx, nameItems[0], textX, y, lh);
		ctx.fillStyle = MID;
		ctx.fillText(time, W - timeW - 2, y + lh / 2);

		ctx.fillStyle = isSelected ? BRIGHT : MID;
		let ly = y + lh;
		for (const line of lines) {
			drawLine(ctx, line, textX, ly, lh);
			ly += lh;
		}
		if (hasReactions) await drawReactions(ctx, note, textX, ly + 1, 16, 4);

		y += height;
		ctx.fillStyle = DIM;
		ctx.fillRect(textX, y - 3, textW, 1);
	}
}

/** D: 1 ノートを大きく描く。 */
export async function renderFocus(ctx: CanvasRenderingContext2D, notes: ViewNote[], selected: number, title: string): Promise<void> {
	ctx.fillStyle = '#000000';
	ctx.fillRect(0, 0, W, H);
	ctx.textBaseline = 'middle';
	const note = notes[selected];
	if (note == null) return;

	const avatarSrc = avatarUrl(note.avatarUrl);
	const avatar = avatarSrc ? await loadSprite(avatarSrc, 56, true) : null;
	if (avatar) ctx.drawImage(avatar, 4, 4);
	ctx.font = font(24);
	ctx.fillStyle = BRIGHT;
	const nameItems = wrap(await tokenize(ctx, note.name, 24), W - 72 - 70, 1, 24);
	drawLine(ctx, nameItems[0], 70, 4, 30);
	ctx.font = font(16);
	ctx.fillStyle = MID;
	ctx.fillText(`@${note.username}・${ago(note.createdAt)}前・${title}`, 70, 46);
	const pos = `${selected + 1}/${notes.length}`;
	ctx.fillText(pos, W - ctx.measureText(pos).width - 4, 14);

	ctx.font = font(24);
	ctx.fillStyle = BRIGHT;
	// 画像があれば右に 1 枚目を小さく出し、本文はその左に流す
	const thumbW = 200;
	const thumbH = 150;
	const hasImages = note.images.length > 0;
	if (hasImages) {
		const first = note.images[0];
		const photo = first.sensitive ? null : await loadPhoto(first.url, thumbW, thumbH);
		const x = W - thumbW - 4;
		if (photo) {
			ctx.drawImage(photo, x + Math.floor((thumbW - photo.width) / 2), 68);
		} else {
			ctx.strokeStyle = DIM;
			ctx.strokeRect(x + 0.5, 68.5, thumbW - 1, thumbH - 1);
			ctx.font = font(16);
			ctx.fillStyle = MID;
			const label = first.sensitive ? '閲覧注意' : '画像を取得できません';
			ctx.fillText(label, x + (thumbW - ctx.measureText(label).width) / 2, 68 + thumbH / 2);
		}
		ctx.font = font(16);
		ctx.fillStyle = MID;
		const hint = `タップで画像 ${note.images.length}枚`;
		ctx.fillText(hint, W - ctx.measureText(hint).width - 4, 68 + thumbH + 12);
		ctx.font = font(24);
		ctx.fillStyle = BRIGHT;
	}
	const lines = wrap(await tokenize(ctx, note.body, 28), hasImages ? W - thumbW - 20 : W - 12, 6, 24);
	let y = 68;
	for (const line of lines) {
		drawLine(ctx, line, 6, y, 30);
		y += 30;
	}
	ctx.font = font(16);
	await drawReactions(ctx, note, 6, H - 28, 24, 6);
}

/** 添付画像を全画面で 1 枚ずつ描く。閲覧注意の画像は reveal が true になるまで出さない。 */
export async function renderImage(ctx: CanvasRenderingContext2D, note: ViewNote, index: number, reveal: boolean): Promise<void> {
	ctx.fillStyle = '#000000';
	ctx.fillRect(0, 0, W, H);
	ctx.textBaseline = 'middle';
	const image = note.images[index];
	if (image == null) return;
	ctx.font = font(16);
	const center = (text: string, y: number): void => {
		ctx.fillStyle = MID;
		ctx.fillText(text, (W - ctx.measureText(text).width) / 2, y);
	};
	if (image.sensitive && !reveal) {
		center('閲覧注意', H / 2 - 12);
		center('タップで表示', H / 2 + 12);
	} else {
		const photo = await loadPhoto(image.url, W, H);
		if (photo) ctx.drawImage(photo, Math.floor((W - photo.width) / 2), Math.floor((H - photo.height) / 2));
		else center('画像を取得できません', H / 2);
	}
	// 何枚目かを左上に小さく重ねる
	const label = `${index + 1}/${note.images.length}`;
	const lw = ctx.measureText(label).width + 8;
	ctx.fillStyle = '#000000';
	ctx.fillRect(0, 0, lw, 20);
	ctx.fillStyle = BRIGHT;
	ctx.fillText(label, 4, 10);
}

/** 576×288 を 16 階調に量子化し、288×144 の 4 タイルに分ける。 */
export function toTiles(ctx: CanvasRenderingContext2D): { gray: Uint8Array; tiles: HTMLCanvasElement[] } {
	const data = ctx.getImageData(0, 0, W, H);
	const px = data.data;
	const gray = new Uint8Array(W * H);
	for (let i = 0; i < gray.length; i++) {
		const l = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
		const level = Math.round(l / 17);
		gray[i] = level;
		px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = level * 17;
		px[i * 4 + 3] = 255;
	}
	ctx.putImageData(data, 0, 0);
	const tiles: HTMLCanvasElement[] = [];
	for (let t = 0; t < 4; t++) {
		const tile = document.createElement('canvas');
		tile.width = W / 2;
		tile.height = H / 2;
		tile.getContext('2d')!.drawImage(ctx.canvas, (t % 2) * (W / 2), Math.floor(t / 2) * (H / 2), W / 2, H / 2, 0, 0, W / 2, H / 2);
		tiles.push(tile);
	}
	return { gray, tiles };
}

export function tileHash(gray: Uint8Array, t: number): number {
	const x0 = (t % 2) * (W / 2);
	const y0 = Math.floor(t / 2) * (H / 2);
	let h = 2166136261;
	for (let y = 0; y < H / 2; y++) {
		for (let x = 0; x < W / 2; x++) {
			h = Math.imul(h ^ gray[(y0 + y) * W + x0 + x], 16777619);
		}
	}
	return h >>> 0;
}

export async function ensureFont(sample: string): Promise<void> {
	await Promise.all([16, 24].map((size) => document.fonts.load(font(size), sample + '…⇄@0123456789/:分秒時間日前')));
}
