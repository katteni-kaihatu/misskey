/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import locales from 'i18n';
import { updateI18n } from '@/i18n.js';
import Recent from '@/pages/bubble-challenge.recent.vue';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApiGet: api }));
const global = { stubs: {
	MkAvatar: { template: '<span role="img" aria-label="avatar"/>' },
	MkUserName: { props: ['user'], template: '<span>{{ user.name }}</span>' },
} };
const row = (name: string, earned = 205) => ({ id: name, user: { id: name, name }, stake: 100, earned, net: earned - 100 });

beforeEach(() => { api.mockReset(); updateI18n(locales['ja-JP']); });
afterEach(cleanup);

test('renders compact result amounts and losses without links or replay actions', async () => {
	api.mockResolvedValue([row('player-a'), row('player-b', 3)]);
	const view = render(Recent, { props: { gameMode: 'normal' }, global });
	await view.findByText('player-a');
	expect(view.getByText('最近の結果 (NORMAL)')).toBeTruthy();
	expect(view.getByRole('group', { name: '参加費 100🐘、獲得 205🐘、収支 +105🐘' })).toBeTruthy();
	expect(view.getByRole('group', { name: '参加費 100🐘、獲得 3🐘、収支 -97🐘' })).toBeTruthy();
	expect(view.container.querySelectorAll('a, button')).toHaveLength(0);
	expect(api).toHaveBeenCalledExactlyOnceWith('bubble-game/challenge-history', { gameMode: 'normal' });
});

test('a late response cannot replace the newly selected style', async () => {
	let resolveOld!: (value: unknown) => void;
	api.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
	api.mockResolvedValueOnce([row('yen-player')]);
	const view = render(Recent, { props: { gameMode: 'normal' }, global });
	await view.rerender({ gameMode: 'yen' });
	await view.findByText('yen-player');
	resolveOld([row('old-player')]);
	await nextTick();
	expect(view.queryByText('old-player')).toBeNull();
	expect(view.getByText('yen-player')).toBeTruthy();
	expect(api).toHaveBeenCalledTimes(2);
});

test('empty history and failed requests are distinct, and a style change retries', async () => {
	api.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([row('recovered')]);
	const view = render(Recent, { props: { gameMode: 'normal' }, global });
	await view.findByText('まだ結果はありません。');
	await view.rerender({ gameMode: 'square' });
	await view.findByText('最近の結果を取得できませんでした。');
	await view.rerender({ gameMode: 'sweets' });
	await waitFor(() => expect(view.queryByText('recovered')).toBeTruthy());
	expect(view.queryByText('最近の結果を取得できませんでした。')).toBeNull();
});
