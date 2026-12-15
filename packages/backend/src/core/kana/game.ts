/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { createHmac } from 'node:crypto';
import { guesses, answers } from './words.js';

export const rewards = [600, 500, 400, 300, 200, 100];

export function japanDay(now = Date.now()): string {
	return new Date(now + 9 * 3600000).toISOString().slice(0, 10);
}

export function answerFor(seed: string, secret: string): string {
	// One secret permutation per cycle, shared across all workers and players.
	const day = Date.parse(seed) / 86400000;
	const cycle = Math.floor(day / answers.length);
	const deck = answers.map(word => ({
		word, key: createHmac('sha256', secret).update(cycle + ':' + word).digest(),
	}));
	deck.sort((a, b) => a.key.compare(b.key));
	return deck[day % answers.length].word;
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
