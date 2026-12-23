/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import MkNoteInfo from '@/components/MkNoteInfo.vue';

vi.mock('@/i18n.js', () => ({ i18n: { ts: { postingClient: 'Posted via', _visibility: { public: 'Public' } } } }));

afterEach(cleanup);

test('renders the posting client as isolated plain text and omits the entire item when missing', async () => {
	const props = { to: '/notes/test', createdAt: '2026-12-23T00:00:00Z', visibility: 'public' as const };
	const view = render(MkNoteInfo, { props, global: { stubs: { MkA: true, MkTime: true } } });
	expect(view.queryByTitle('Posted via')).toBeNull();
	expect(view.getByText('Public')).toBeDefined();
	await view.rerender({ postingClient: '<img src=x>' });
	expect(view.getByTitle('Posted via').querySelector('bdi')?.textContent).toBe('<img src=x>');
	expect(view.container.querySelector('img')).toBeNull();
});
