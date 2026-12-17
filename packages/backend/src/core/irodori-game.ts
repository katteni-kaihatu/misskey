/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const side = 9;
const area = side * side;
const colors = 7;

export type Board = {
	cells: number[];
	next: number[];
	star: number;
	score: number;
	moves: number;
	seed: number;
	removed: number;
	bonuses: number;
	history: number[];
};

export function prize(score: number): number {
	return Math.min(6, Math.floor(score / 40)) * 100;
}

export function japanDay(now = Date.now()): string {
	return new Date(now + 9 * 3600000).toISOString().slice(0, 10);
}

function draw(board: Board, limit: number): number {
	board.seed = (Math.imul(1664525, board.seed) + 1013904223) >>> 0;
	return Math.floor(board.seed / 4294967296 * limit);
}

function emptyCell(board: Board): number {
	const empty = board.cells.flatMap((color, i) => color ? [] : [i]);
	return empty.length ? empty[draw(board, empty.length)] : -1;
}

function queue(board: Board): number[] {
	return Array.from({ length: 3 }, () => draw(board, colors) + 1);
}

export function start(seed: number): Board {
	const board: Board = { cells: Array(area).fill(0), seed: seed >>> 0, next: [], star: 0, score: 0, moves: 0, removed: 0, bonuses: 0, history: [] };
	// Give the first turn a discoverable path to the star.
	const row = 2 + draw(board, 5);
	const center = row * side + 3 + draw(board, 3);
	const color = draw(board, colors) + 1;
	board.star = center;
	for (const offset of [-2, -1, 1, 2, 2 * side]) board.cells[center + offset] = color;
	const remaining = Array.from({ length: area }, (_, i) => i).filter(i => !board.cells[i] && i !== center && i !== center + side);
	for (let i = 0; i < 12; i++) {
		const [cell] = remaining.splice(draw(board, remaining.length), 1);
		board.cells[cell] = (color + (i % 6)) % colors + 1;
	}
	board.next = queue(board);
	return board;
}

export function isBoard(value: unknown): value is Board {
	const b = value as Board | null;
	const valid = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max;
	return !!b && Array.isArray(b.cells) && b.cells.length === area && b.cells.every(n => valid(n, colors))
		&& Array.isArray(b.next) && b.next.length === 3 && b.next.every(n => n > 0 && valid(n, colors))
		&& valid(b.star, area - 1) && valid(b.score, Number.MAX_SAFE_INTEGER)
		&& valid(b.moves, Number.MAX_SAFE_INTEGER) && valid(b.seed, 0xffffffff)
		&& valid(b.removed, Number.MAX_SAFE_INTEGER) && valid(b.bonuses, b.moves)
		&& Array.isArray(b.history) && b.history.length <= 10 && b.history.every(n => n > 0 && valid(n, colors));
}

function step(index: number, dx: number, dy: number): number {
	const x = index % side + dx;
	const y = Math.floor(index / side) + dy;
	return x < 0 || y < 0 || x >= side || y >= side ? -1 : y * side + x;
}

// A shortest path tree for highlighting and animating legal destinations.
export function routes(cells: number[], from: number): number[] {
	const parent: number[] = Array(area).fill(-1);
	if (!cells[from]) return parent;
	const visit = [from];
	for (const pos of visit) {
		for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
			const i = step(pos, dx, dy);
			if (i < 0 || cells[i] || parent[i] !== -1) continue;
			parent[i] = pos;
			visit.push(i);
		}
	}
	return parent;
}

export function matches(cells: number[]): number[] {
	const found = new Set<number>();
	for (const [i, color] of cells.entries()) {
		if (!color) continue;
		for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
			if (cells[step(i, -dx, -dy)] === color) continue;
			const line: number[] = [];
			for (let p = i; cells[p] === color; p = step(p, dx, dy)) line.push(p);
			if (line.length >= 5) for (const p of line) found.add(p);
		}
	}
	return [...found];
}

export function play(original: Board, from: number, to: number) {
	const parent = routes(original.cells, from);
	if (!(parent[to] >= 0)) return null;
	const path = [to];
	while (path[0] !== from) path.unshift(parent[path[0]]);
	const board = { ...original, cells: [...original.cells], moves: original.moves + 1 };
	board.cells[to] = board.cells[from];
	board.cells[from] = 0;
	let cleared = matches(board.cells);
	const added: number[] = [];
	if (!cleared.length) {
		for (const color of board.next) {
			const i = emptyCell(board);
			if (i < 0) break;
			board.cells[i] = color;
			added.push(i);
		}
		board.next = queue(board);
		cleared = matches(board.cells);
	}
	const bonus = cleared.includes(board.star);
	const beforeClear = [...board.cells];
	if (cleared.length) {
		board.removed += cleared.length;
		if (bonus) board.bonuses++;
		board.history = [...board.history, ...new Set(cleared.map(i => board.cells[i]))].slice(-10);
		board.score += (10 + 4 * (cleared.length - 5)) * (bonus ? 2 : 1);
		for (const i of cleared) board.cells[i] = 0;
		if (bonus) board.star = emptyCell(board);
	}
	// Keep the game playable even if the last five marbles disappear.
	if (!board.cells.some(Boolean)) {
		for (const color of board.next) {
			const i = emptyCell(board);
			board.cells[i] = color;
			added.push(i);
		}
		board.next = queue(board);
	}
	return { board, path, cleared, added, bonus, beforeClear };
}
