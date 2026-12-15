/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
// Read-only smoke test for scripts/kana-local.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { username, password } = JSON.parse(readFileSync(new URL('../.config/kana-local.json', import.meta.url), 'utf8'));
const api = 'http://127.0.0.1:3218/api/';
function post(url, params) {
	return fetch(url, {
		method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(params),
	});
}
const { i } = await (await post(api + 'signin-flow', { username, password })).json();
assert.ok(i);
assert.equal((await (await post(api + 'daily-kana', { action: 'show' })).json()).error.code, 'ACCESS_DENIED');
const state = await (await post(api + 'daily-kana', { action: 'show', i })).json();
assert.deepEqual(state.schedule, [600, 500, 400, 300, 200, 100]);
assert.equal(state.marks.length, state.guesses.length);
if (!state.won && state.guesses.length < state.schedule.length) assert.equal(state.answer, null);
assert.equal((await (await post(api + 'daily-kana', { action: 'reset', i })).json()).error.code, 'INVALID_PARAM');
console.log('Daily limits and answer visibility checked.');
