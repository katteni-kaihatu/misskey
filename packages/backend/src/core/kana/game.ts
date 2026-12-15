/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { createHmac } from 'node:crypto';
import { guesses, answers } from './words.js';

export const rewards = [600, 500, 400, 300, 200, 100];

export function japanPuzzle(now = Date.now()) {
	const local = new Date(now + 9 * 3600000);
	return { day: local.toISOString().slice(0, 10), afternoon: local.getUTCHours() >= 12 };
}

export function answerFor(puzzle: ReturnType<typeof japanPuzzle>, secret: string): string {
	// Continue the original shuffle from the last daily puzzle on release day.
	const day = Date.parse(puzzle.day) / 86400000;
	const firstDay = Date.parse('2026-12-15') / 86400000;
	const index = day + Math.max(0, day - firstDay) + Number(puzzle.afternoon);
	const cycle = Math.floor(index / answers.length);
	const position = index % answers.length;
	const deck = shuffle(cycle, secret);
	// A new shuffle can start on either side of noon. Avoid repeating its predecessor.
	if (position < 2 && deck[0].word === shuffle(cycle - 1, secret).at(-1)?.word) {
		return deck[1 - position].word;
	}
	return deck[position].word;
}

function shuffle(cycle: number, secret: string) {
	const deck = answers.map(word => ({
		word, key: createHmac('sha256', secret).update(cycle + ':' + word).digest(),
	}));
	deck.sort((a, b) => a.key.compare(b.key));
	return deck;
}

export function normalizeGuess(input: string): string | null {
	const word = input.trim().normalize('NFKC').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96));
	return guesses.has(word) ? word : null;
}

// Reserve exact matches before handing out partial matches for duplicate kana.
export function evaluate(answer: string, guess: string): string {
	const remaining = [...answer];
	const marks: string[] = [...guess].map((letter, index) => {
		if (letter !== answer[index]) return '×';
		remaining[index] = '';
		return '◎';
	});
	for (const [index, letter] of [...guess].entries()) {
		if (marks[index] === '◎') continue;
		const position = remaining.indexOf(letter);
		if (position === -1) continue;
		remaining[position] = '';
		marks[index] = '△';
	}
	return marks.join('');
}

// Columns in a vertical gojuon chart. Spaces preserve vowel positions.
// ん and っ have no vowel, so neither gives a directional hint.
const columns = [
	'あいうえお', 'かきくけこ', 'さしすせそ', 'たちつてと', 'なにぬねの',
	'はひふへほ', 'まみむめも', 'や ゆ よ', 'らりるれろ', 'わ   を',
	'がぎぐげご', 'ざじずぜぞ', 'だぢづでど', 'ばびぶべぼ', 'ぱぴぷぺぽ',
	'ぁぃぅぇぉ', 'ゃ ゅ ょ',
];

export function directionHints(answer: string, guess: string, marks: string): string {
	return [...guess].map((letter, index) => {
		if (marks[index] !== '×') return '.';
		const column = columns.find(group => group.includes(letter));
		const target = columns.find(group => group.includes(answer[index]));
		if (!column || !target) return '.';
		if (column === target) return '↕';
		return column.indexOf(letter) === target.indexOf(answer[index]) ? '↔' : '.';
	}).join('');
}
