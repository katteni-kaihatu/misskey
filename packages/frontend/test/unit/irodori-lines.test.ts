/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import locales from 'i18n';
import { updateI18n } from '@/i18n.js';
import { isBoard, japanDay, matches, play, routes, start } from '@/pages/irodori-game.js';
import Page from '@/pages/irodori-lines.vue';

vi.mock('@/page.js', () => ({ definePage: vi.fn() }));
vi.mock('@/i.js', () => ({ $i: null }));
vi.mock('@/os.js', () => ({ post: vi.fn() }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));

const global = { stubs: { PageWithHeader: { template: '<main><slot/></main>' } } };

beforeEach(() => {
	updateI18n(locales['ja-JP']);
	window.localStorage.clear();
	vi.stubGlobal('matchMedia', () => ({ matches: true }));
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

test('daily games switch at midnight JST and have a reachable opening bonus', () => {
	expect(japanDay(Date.parse('2026-12-16T14:59:59.999Z'))).toBe('2026-12-16');
	expect(japanDay(Date.parse('2026-12-16T15:00:00Z'))).toBe('2026-12-17');
	for (let day = 20261201; day <= 20261231; day++) {
		const b = start(day);
		expect(isBoard(b)).toBe(true);
		expect(b).toEqual(start(day));
		expect(matches(b.cells)).toEqual([]);
		const move = play(b, b.star + 18, b.star);
		expect(move?.path).toEqual([b.star + 18, b.star + 9, b.star]);
		expect(move?.board.score).toBe(20);
		expect(move?.added).toEqual([]);
		expect(move?.board.next).toEqual(b.next);
		expect(b.moves).toBe(0);
	}
});

test('no diagonal shortcuts, blocked cells or wrapping between rows', () => {
	const b = start(11);
	b.cells.fill(0);
	b.cells[8] = 1;
	b.cells[7] = 1;
	b.cells[17] = 1;
	expect(play(b, 8, 9)).toBeNull();
	expect(play(b, 8, 16)).toBeNull();
	expect(play(b, 8, 7)).toBeNull();
	expect(play(b, 0, 1)).toBeNull();
	b.cells[17] = 0;
	expect(routes(b.cells, 8)[16]).toBe(17);
	const move = play(b, 8, 16);
	expect(move?.added.map(i => move.board.cells[i])).toEqual(b.next);
	expect(move?.board.moves).toBe(1);
	expect(move?.board.score).toBe(0);
});

test.each([1, 9, 10, 8])('matches a long line, stride %i', stride => {
	const b = start(1);
	b.cells.fill(0);
	const indexes = Array.from({ length: 6 }, (_, i) => (stride === 8 ? 8 : 0) + stride * i);
	for (const i of indexes) b.cells[i] = 4;
	expect(matches(b.cells)).toEqual(indexes);
});

test('counts an intersection once and replenishes an empty board', () => {
	const b = start(1);
	b.cells.fill(0);
	for (const i of [38, 39, 41, 42, 22, 31, 49, 58]) b.cells[i] = 2;
	b.cells[40] = 2;
	expect(matches(b.cells)).toHaveLength(9);
	b.cells.fill(0);
	b.cells.fill(1, 0, 4);
	b.cells[13] = 1;
	const move = play(b, 13, 4);
	expect(move?.board.score).toBe(10);
	expect(move?.board.cells.filter(Boolean)).toHaveLength(3);
});

test('resolves a last spawn before declaring a full board', () => {
	const b = start(1);
	b.cells = Array.from({ length: 81 }, (_, i) => i % 7 + 1);
	b.cells[1] = 0;
	b.next = [2, 3, 4];
	expect(play(b, 0, 1)?.board.cells.every(Boolean)).toBe(true);
	b.cells.fill(6, 2, 5);
	b.cells[5] = 2;
	b.cells[0] = 6;
	b.next[0] = 6;
	const turn = play(b, 0, 1);
	expect(turn?.cleared).toEqual([0, 1, 2, 3, 4]);
	expect(turn?.board.cells.every(Boolean)).toBe(false);
});

test('can undo in free mode and resume a daily score', async () => {
	const view = render(Page, { global });
	const move = async () => {
		const cells = view.getByRole('group').querySelectorAll('button');
		const star = Array.from(cells).findIndex(c => c.getAttribute('aria-label')?.includes('星のマス'));
		await fireEvent.click(cells[star + 18]);
		expect(cells[star].getAttribute('aria-label')).toContain('移動できます');
		await fireEvent.click(cells[star]);
	};
	await move();
	expect(view.getAllByText('20')).toHaveLength(2);
	await fireEvent.click(view.getByText('フリー'));
	await move();
	await fireEvent.click(view.getByText('1手戻す'));
	expect(view.getByText('0')).toBeTruthy();
	await fireEvent.click(view.getByText('今日の盤面'));
	expect(view.getAllByText('20')).toHaveLength(2);
});

test('ignores a stale move just after midnight', async () => {
	const time = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-16T14:59:59.999Z'));
	const view = render(Page, { global });
	const cells = view.getByRole('group').querySelectorAll('button');
	const star = start(20261216).star;
	await fireEvent.click(cells[star + 18]);
	time.mockReturnValue(Date.parse('2026-12-16T15:00:00Z'));
	await fireEvent.click(cells[star]);
	expect(JSON.parse(window.localStorage.getItem('irodoriLines:guest:today') ?? '{}')).toMatchObject({
		day: '2026-12-17', board: start(20261217),
	});
});
