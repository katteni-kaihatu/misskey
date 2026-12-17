/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import locales from 'i18n';
import { updateI18n } from '@/i18n.js';
import Page from '@/pages/daily-kana.vue';

const api = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
vi.mock('@/os.js', () => ({ post }));
vi.mock('@/page.js', () => ({ definePage: vi.fn() }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));
vi.mock('@/components/MkButton.vue', () => ({ default: { template: '<button><slot/></button>' } }));
const global = { stubs: { PageWithHeader: { template: '<main><slot/></main>' }, MkLoading: true } };
const round = { id: 'day', day: '2099-01-01', afternoon: false, hasWallet: true, won: false, guesses: [], marks: [], reward: 0, schedule: [600, 500, 400, 300, 200, 100] };

beforeEach(() => {
	api.mockReset();
	post.mockReset();
	updateI18n(locales['ja-JP']);
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

test.each([false, true])('refreshes the puzzle at the next JST boundary on focus, afternoon=%s', async afternoon => {
	const nextDay = afternoon ? '2099-01-02' : round.day;
	const boundary = Date.parse(nextDay + (afternoon ? 'T00' : 'T12') + ':00:00+09:00');
	const time = vi.spyOn(Date, 'now').mockReturnValue(boundary - 1);
	api.mockResolvedValueOnce({ ...round, afternoon })
		.mockResolvedValueOnce({ ...round, id: 'next', day: nextDay, afternoon: !afternoon });
	const view = render(Page, { global });
	const input = await view.findByPlaceholderText('ひらがな5文字') as HTMLInputElement;
	await fireEvent.update(input, 'ぞう');
	window.dispatchEvent(new Event('focus'));
	expect(api).toHaveBeenCalledTimes(1);
	time.mockReturnValue(boundary);
	window.dispatchEvent(new Event('focus'));
	expect(await view.findByText(nextDay + (afternoon ? ' 午前' : ' 午後'))).toBeTruthy();
	expect(input.value).toBe('');
	expect(view.getByText('600🐘')).toBeTruthy();
});

test('restores progress, shows the payout without a receipt and disables further guesses', async () => {
	api.mockResolvedValueOnce({ ...round, guesses: ['さくらもち'], marks: ['×××××'] })
		.mockResolvedValueOnce({ ...round, guesses: ['さくらもち', 'ぞうつかい'], marks: ['×××××', '◎◎◎◎◎'], won: true, reward: 500, receipt: 94 });
	const view = render(Page, { global });
	const input = await view.findByPlaceholderText('ひらがな5文字');
	expect(view.queryByText('ノートで共有')).toBeNull();
	expect(view.queryByText('答えを見る')).toBeNull();
	expect(view.queryByText('別の問題でもう一度')).toBeNull();
	await fireEvent.update(input, 'ぞうつかい');
	await fireEvent.submit(input.closest('form')!);
	expect(api).toHaveBeenLastCalledWith('daily-kana', { action: 'guess', id: 'day', turn: 1, word: 'ぞうつかい' });
	expect(await view.findByText(/500🐘を振り込みました/)).toBeTruthy();
	expect(view.queryByText(/取引番号/)).toBeNull();
	expect(view.queryByText(/また明日/)).toBeNull();
	expect(view.queryByPlaceholderText('ひらがな5文字')).toBeNull();
});

test('a player without a wallet can solve and share without a payout', async () => {
	const guest = { ...round, hasWallet: false };
	api.mockResolvedValueOnce(guest)
		.mockResolvedValueOnce({ ...guest, guesses: ['ぞうつかい'], marks: ['◎◎◎◎◎'], won: true, answer: 'ぞうつかい' });
	const view = render(Page, { global });
	const input = await view.findByPlaceholderText('ひらがな5文字');
	expect(view.getByText(/報酬なしでも遊べます/)).toBeTruthy();
	expect(view.getByRole('link', { name: /🐘銀行にログイン/ }).getAttribute('href')).toBe('https://zoubank.resonite.love/login');
	expect(view.queryByText('600🐘')).toBeNull();
	expect(view.queryByText(/自動で振り込まれます/)).toBeNull();
	await fireEvent.update(input, 'ぞうつかい');
	await fireEvent.submit(input.closest('form')!);
	expect(await view.findByText('正解！ 今回は報酬なしです。')).toBeTruthy();
	expect(view.queryByPlaceholderText('ひらがな5文字')).toBeNull();
	await fireEvent.click(view.getByText('ノートで共有'));
	expect(post.mock.calls[0][0].initialText).toContain('1/6\n\n🟩🟩🟩🟩🟩');
	expect(post.mock.calls[0][0].initialText).not.toContain('🐘');
});

test('returning from bank login updates rewards without clearing input', async () => {
	api.mockResolvedValueOnce({ ...round, hasWallet: false }).mockResolvedValueOnce(round);
	const view = render(Page, { global });
	const input = await view.findByPlaceholderText('ひらがな5文字') as HTMLInputElement;
	await fireEvent.update(input, 'ぞう');
	window.dispatchEvent(new Event('focus'));
	expect(await view.findByText('600🐘')).toBeTruthy();
	expect(input.value).toBe('ぞう');
	expect(view.queryByText(/報酬なしでも遊べます/)).toBeNull();
});

test('shows direction hints on the restored board and leaves the keyboard unchanged', async () => {
	api.mockResolvedValueOnce({
		...round, guesses: ['りょうきん', 'しょうだん'], marks: ['×◎◎×◎', '◎◎◎×◎'], hints: ['↔....', '...↕.'],
	});
	const view = render(Page, { global });
	await view.findByPlaceholderText('ひらがな5文字');
	const horizontal = view.getByRole('img', { name: '同じ段（り・し）' });
	const vertical = view.getByRole('img', { name: '同じ行（だ・で）' });
	expect(horizontal.parentElement?.textContent).toContain('り');
	expect(vertical.parentElement?.textContent).toContain('だ');
	expect(horizontal.classList.contains('ti-arrows-horizontal')).toBe(true);
	expect(vertical.classList.contains('ti-arrows-vertical')).toBe(true);
	expect(view.getByRole('button', { name: 'り 使われていない' }).getAttribute('data-mark')).toBe('×');
});

test('shares hints as arrow emoji without revealing words or the bank receipt', async () => {
	api.mockResolvedValueOnce({
		...round, guesses: ['ありがたい', 'あいことば'], marks: ['◎×××△', '◎◎◎◎◎'],
		hints: ['.↔.↕.', '.....'], answer: 'あいことば', won: true, reward: 500, receipt: 94,
	});
	const view = render(Page, { global });
	const share = await view.findByText('ノートで共有');
	expect(post).not.toHaveBeenCalled();
	await fireEvent.click(share);
	expect(post).toHaveBeenCalledWith({
		initialText: `#ことば日和 2099-01-01 午前 2/6 500🐘\n\n🟩↔️⬜↕️🟨\n🟩🟩🟩🟩🟩\n\n${window.location.origin}/daily-kana`,
		instant: true,
	});
});

test('allows a sixth guess for 100 elephants and shares 6/6', async () => {
	const guesses = ['さくらもち', 'かきごおり', 'おおみそか', 'あさごはん', 'しんぶんし'];
	const marks = ['×××××', '△××××', '××××△', '×××××', '×××××'];
	api.mockResolvedValueOnce({ ...round, guesses, marks })
		.mockResolvedValueOnce({ ...round, guesses: [...guesses, 'ぞうつかい'], marks: [...marks, '◎◎◎◎◎'], won: true, reward: 100, receipt: 95 });
	const view = render(Page, { global });
	const input = await view.findByPlaceholderText('ひらがな5文字');
	await fireEvent.update(input, 'ぞうつかい');
	await fireEvent.submit(input.closest('form')!);
	expect(api).toHaveBeenLastCalledWith('daily-kana', { action: 'guess', id: 'day', turn: 5, word: 'ぞうつかい' });
	await fireEvent.click(await view.findByText('ノートで共有'));
	expect(post.mock.calls[0][0].initialText).toContain('6/6 100🐘');
});

test('shares all six rows on a loss without revealing the answer', async () => {
	api.mockResolvedValueOnce({
		...round, afternoon: true, guesses: ['さくらもち', 'かきごおり', 'おおみそか', 'あさごはん', 'しんぶんし', 'たまごやき'],
		marks: ['×××××', '△××××', '××××△', '×××××', '×××××', '×××××'], answer: 'ぞうつかい',
	});
	const view = render(Page, { global });
	await fireEvent.click(await view.findByText('ノートで共有'));
	expect(post.mock.calls[0][0].initialText).toBe(
		`#ことば日和 2099-01-01 午後 X/6\n\n⬜⬜⬜⬜⬜\n🟨⬜⬜⬜⬜\n⬜⬜⬜⬜🟨\n⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜\n\n${window.location.origin}/daily-kana`,
	);
});

test('omits unconfirmed payouts while the transfer is pending', async () => {
	api.mockResolvedValueOnce({ ...round, guesses: ['ぞうつかい'], marks: ['◎◎◎◎◎'], pending: true, won: true, reward: 600 });
	const view = render(Page, { global });
	await fireEvent.click(await view.findByText('ノートで共有'));
	expect(post.mock.calls[0][0].initialText).toContain('1/6\n\n🟩🟩🟩🟩🟩');
});

test('on-screen kana input includes small and voiced letters and stops at five', async () => {
	api.mockResolvedValueOnce(round);
	const view = render(Page, { global });
	const input = await view.findByPlaceholderText('ひらがな5文字') as HTMLInputElement;
	const keyboard = view.getByRole('group', { name: '五十音キーボード' });
	const keys = [...keyboard.querySelectorAll('button')].filter(button => button.textContent?.trim().length === 1);
	expect(new Set(keys.map(key => key.textContent?.trim())).size).toBe(80);
	expect(keys.slice(0, 46).map(key => key.textContent?.trim()).join('')).toBe('あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん');
	expect(keys.slice(46).map(key => key.textContent?.trim()).join('')).toBe('がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽぁぃぅぇぉゃゅょっ');
	const press = (name: string) => fireEvent.click(view.getByRole('button', { name }));
	for (const key of 'きゃっぷが') await press(key);
	expect(input.value).toBe('きゃっぷが');
	expect(view.getByRole('button', { name: 'あ' }).hasAttribute('disabled')).toBe(true);
	await press('1字消す');
	expect(input.value).toBe('きゃっぷ');
	await press('全消去');
	expect(input.value).toBe('');
	expect(api).toHaveBeenCalledTimes(1);
});

test('restored hints keep the best mark per kana, even with duplicate letters', async () => {
	api.mockResolvedValueOnce({ ...round, guesses: ['しんぶんし'], marks: ['◎△×××'] });
	const view = render(Page, { global });
	await view.findByPlaceholderText('ひらがな5文字');
	for (const [name, mark] of [['し 位置も同じ', '◎'], ['ん 別の位置', '△'], ['ぶ 使われていない', '×']]) {
		expect(view.getByRole('button', { name }).getAttribute('data-mark')).toBe(mark);
	}
	await fireEvent.click(view.getByRole('button', { name: 'し 位置も同じ' }));
	expect((view.getByPlaceholderText('ひらがな5文字') as HTMLInputElement).value).toBe('し');
});
