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
