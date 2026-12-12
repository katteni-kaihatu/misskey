/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import locales from 'i18n';
import { updateI18n, i18n } from '@/i18n.js';
import Page from '@/pages/bubble-challenge.vue';

const mocks = vi.hoisted(() => ({ api: vi.fn(), confirm: vi.fn(), send: vi.fn(), dispose: vi.fn(), share: vi.fn(), channelHandlers: new Map<string, (...args: any[]) => void>(), streamHandlers: new Map<string, () => void>(), clearLevel: 0, checkpoint: { frame: 60, inputs: [{ frame: 30, sequence: 1, operation: 'drop', x: 225 }] } }));
vi.mock('@/i.js', () => ({ $i: { id: 'testuser' } }));
vi.mock('@/page.js', () => ({ definePage: vi.fn() }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: mocks.api }));
vi.mock('@/os.js', () => ({ confirm: mocks.confirm, apiWithDialog: mocks.api, post: vi.fn() }));
vi.mock('@/components/MkModal.vue', () => ({ default: { template: '<div><slot/></div>' } }));
vi.mock('@/stream.js', () => ({ useStream: () => ({ useChannel: () => ({ send: mocks.send, on: (name: string, cb: (...args: any[]) => void) => mocks.channelHandlers.set(name, cb), dispose: mocks.dispose }), on: (name: string, cb: () => void) => mocks.streamHandlers.set(name, cb), off: vi.fn() }) }));
vi.mock('@/components/MkButton.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ props: ['disabled'], emits: ['click'], setup: (props, { slots, emit }) => () => h('button', { disabled: props.disabled, onClick: () => emit('click') }, slots.default?.()) }) };
});
vi.mock('@/components/MkInfo.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ setup: (_, { slots }) => () => h('aside', slots.default?.()) }) };
});
vi.mock('@/components/MkSwitch.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ setup: (_, { slots }) => () => h('label', slots.default?.()) }) };
});
vi.mock('@/components/MkSelect.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ props: ['modelValue', 'items'], emits: ['update:modelValue'], setup: (props, { emit }) => () => h('select', { value: props.modelValue, onChange: (event: Event) => emit('update:modelValue', (event.target as HTMLSelectElement).value) }, props.items.map((item: { label: string; value: string }) => h('option', { value: item.value }, item.label))) }) };
});
vi.mock('@/pages/drop-and-fusion.game.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ props: ['gameMode', 'initialGame', 'paused'], emits: ['gameOver', 'fusion', 'bonusClear'], setup: (props, { slots, expose, emit }) => {
		expose({ getCheckpoint: () => mocks.checkpoint, stop: () => emit('gameOver'), share: mocks.share });
		return () => h('section', { 'data-testid': 'original-game', 'data-mode': props.gameMode, 'data-paused': String(props.paused), 'data-version': props.initialGame.gameVersion, 'data-chance': props.initialGame.bonusChancePercent, onClick: () => props.initialGame.gameVersion >= 6 ? emit('bonusClear', mocks.clearLevel) : emit('fusion', null, 1, true) }, [slots.status?.(), slots.controls?.({ isGameOver: false }), slots.resultActions?.({ replay: vi.fn(), exportLog: vi.fn() })]);
	} }) };
});
const session = { id: 'b8d98225-42d2-465d-89f0-a58e3c294759', phase: 'playing', stake: 100, rewardMultiplier: 5, fragmentCap: 10, fragmentEvery: 8, fragmentProgress: 0, annihilations: 0, fragments: 0, earned: 0, score: 0, maxCombo: 0, frame: 0, sequence: 0, hold: null, next: [1, 2], bodies: [], paymentUrl: null, lastError: null };
const reply = { enabled: true, settings: { stakes: [100, 200, 500], rewardMultiplier: 5, fragmentPercent: 10 }, session: { ...session, replay: { seed: 'local-seed', frame: 0, inputs: [] } } };
let page: ReturnType<typeof render>;
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await nextTick(); };
beforeEach(() => {
	vi.useFakeTimers(); vi.clearAllMocks(); mocks.channelHandlers.clear(); mocks.streamHandlers.clear();
	updateI18n(locales['ja-JP']); localStorage.setItem('bubble-challenge:testuser', session.id);
	mocks.api.mockResolvedValue(reply); mocks.confirm.mockResolvedValue({ canceled: true });
});
afterEach(() => { page?.unmount(); localStorage.clear(); vi.useRealTimers(); });

test('uses the normal game and sends one websocket checkpoint per second without HTTP polling or button flashing', async () => {
	page = render(Page); await flush();
	expect(page.getByTestId('original-game').getAttribute('data-mode')).toBe('normal');
	expect(mocks.api).toHaveBeenCalledTimes(1);
	expect(mocks.api.mock.calls[0][1].action).toBe('resume');
	const button = page.getByRole('button', { name: i18n.ts._bubbleChallenge.finish });
	for (let second = 1; second <= 10; second++) {
		mocks.channelHandlers.get('state')!({ ...session, frame: second * 60, sequence: 1 });
		await vi.advanceTimersByTimeAsync(1000);
		expect(button.hasAttribute('disabled')).toBe(false);
	}
	expect(mocks.api).toHaveBeenCalledTimes(1);
	expect(mocks.send.mock.calls.filter(call => call[0] === 'sync')).toHaveLength(10);
});

test('pauses on a disconnected socket and recovers using a bounded HTTP fallback', async () => {
	page = render(Page); await flush();
	mocks.streamHandlers.get('_disconnected_')!(); await nextTick();
	expect(page.getByTestId('original-game').getAttribute('data-paused')).toBe('true');
	mocks.api.mockResolvedValue({ ...reply, session: { ...session, frame: 60, sequence: 1 } });
	await vi.advanceTimersByTimeAsync(1000); await flush();
	expect(mocks.api).toHaveBeenCalledTimes(2);
	expect(mocks.api.mock.calls[1][1].action).toBe('sync');
	expect(page.getByTestId('original-game').getAttribute('data-paused')).toBe('false');
});

test('canceling the quit confirmation does not submit or disable the game', async () => {
	page = render(Page); await flush();
	const button = page.getByRole('button', { name: i18n.ts._bubbleChallenge.finish });
	await fireEvent.click(button); await flush();
	expect(mocks.confirm).toHaveBeenCalledTimes(1);
	expect(mocks.api).toHaveBeenCalledTimes(1);
	expect(button.hasAttribute('disabled')).toBe(false);
});

test('payment completing without a socket resumes the original game instead of staying on loading', async () => {
	mocks.api.mockResolvedValueOnce({ ...reply, session: { ...session, phase: 'pending' } });
	page = render(Page); await flush();
	expect(page.queryByTestId('original-game')).toBeNull();
	mocks.streamHandlers.get('_disconnected_')!();
	await vi.advanceTimersByTimeAsync(1000); await flush();
	expect(mocks.api.mock.calls[1][1].action).toBe('resume');
	expect(page.getByTestId('original-game')).toBeTruthy();
});

test('shares a settled challenge through the normal game image workflow with its reward text', async () => {
	mocks.api.mockResolvedValue({ ...reply, session: { ...reply.session, phase: 'settled', earned: 12, fragments: 12, annihilations: 0 } });
	page = render(Page); await flush();
	await fireEvent.click(page.getByRole('button', { name: i18n.ts._bubbleChallenge.share }));
	expect(mocks.share).toHaveBeenCalledOnce();
	expect(mocks.share).toHaveBeenCalledWith(expect.stringContaining('12🐘'));
	expect(mocks.share.mock.calls[0][0]).toContain('/bubble-challenge');
});

test.each(['square', 'yen', 'sweets'])('restores the %s game style from the server', async (gameMode) => {
	mocks.api.mockResolvedValue({ ...reply, session: { ...reply.session, gameMode } });
	page = render(Page); await flush();
	expect(page.getByTestId('original-game').getAttribute('data-mode')).toBe(gameMode);
});

test('offers all original styles and sends the selected one when creating a paid game', async () => {
	localStorage.clear();
	mocks.api.mockResolvedValue({ ...reply, session: null });
	page = render(Page); await flush();
	const select = page.getByRole('combobox');
	expect([...select.querySelectorAll('option')].map(option => option.textContent)).toEqual(['NORMAL', 'SQUARE', 'YEN', 'SWEETS']);
	await fireEvent.update(select, 'yen');
	await fireEvent.click(page.getByRole('button', { name: i18n.ts._bubbleChallenge.join }));
	expect(mocks.api).toHaveBeenCalledWith('bubble-game/challenge', { action: 'create', stake: 200, gameMode: 'yen', gameVersion: 8 });
});


test('elephant pairs update the local reward immediately without consuming the annihilation cap', async () => {
	mocks.api.mockResolvedValue({ ...reply, session: { ...reply.session, gameVersion: 5, bonusChancePercent: 4, bonusPairs: 2, bonusAmount: 50, earned: 50 } });
	page = render(Page); await flush();
	const game = page.getByTestId('original-game');
	expect(game.getAttribute('data-version')).toBe('5');
	expect(game.getAttribute('data-chance')).toBe('4');
	expect(page.getByText('50🐘')).toBeTruthy();
	await fireEvent.click(game);
	expect(page.getByText('75🐘')).toBeTruthy();
	expect(page.getByText('3回合体 / 75🐘', { exact: false })).toBeTruthy();
	expect(page.queryByText(i18n.ts._bubbleChallenge.fragments, { exact: false })).toBeNull();
});


test('a cleared bubble pays the selected integer level reward immediately', async () => {
	mocks.clearLevel = 6;
	mocks.api.mockResolvedValue({ ...reply, session: { ...reply.session, gameVersion: 6, bonusChancePercent: 4, bonusClears: 2, bonusUnits: 5, bonusAmount: 25, earned: 25 } });
	page = render(Page); await flush();
	expect(page.getByText('25🐘')).toBeTruthy();
	await fireEvent.click(page.getByTestId('original-game'));
	expect(page.getByText('55🐘')).toBeTruthy();
	expect(page.getByText('3個消去 / 55🐘', { exact: false })).toBeTruthy();
});


test('new clear rewards are one fifth without changing v6 games', async () => {
	mocks.clearLevel = 6;
	mocks.api.mockResolvedValue({ ...reply, session: { ...reply.session, gameVersion: 7, bonusChancePercent: 2, bonusClears: 2, bonusUnits: 5, bonusAmount: 5, earned: 5 } });
	page = render(Page); await flush();
	expect(page.getByText('5🐘')).toBeTruthy();
	await fireEvent.click(page.getByTestId('original-game'));
	expect(page.getByText('11🐘')).toBeTruthy();
	expect(page.getByText('3個消去 / 11🐘', { exact: false })).toBeTruthy();
});
