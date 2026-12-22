/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import locales from 'i18n';
import { Default, Measuring, Offline } from '@/components/MkUploaderItems.stories.impl.js';
import MkUploaderItems from '@/components/MkUploaderItems.vue';
import { updateI18n } from '@/i18n.js';

vi.mock('@/composables/use-uploader.js', () => ({ getUploadName: (item: { name: string }) => item.name }));
vi.mock('@/os.js', () => ({}));
vi.mock('@/utility/lightbox.js', () => ({}));
vi.mock('@/components/MkButton.vue', () => ({ default: { template: '<button/>' } }));

afterEach(() => {
	cleanup();
	updateI18n(locales['en-US']);
});

test('shows live upload details only while sending data', async () => {
	updateI18n(locales['ja-JP']);
	const { getByText, queryByText, rerender } = render(MkUploaderItems, {
		props: Measuring.args,
		global: {
			stubs: { MkCondensedLine: true, MkSystemIcon: true },
			directives: { panel: () => {} },
		},
	});
	expect(getByText('1並列')).toBeTruthy();
	expect(getByText('速度を計測中')).toBeTruthy();
	expect(queryByText(/残り約/)).toBeNull();
	await rerender(Default.args);
	expect(getByText('3並列')).toBeTruthy();
	expect(getByText('3MB/s')).toBeTruthy();
	expect(getByText('残り約2分8秒')).toBeTruthy();
	await rerender(Offline.args);
	expect(queryByText('3並列')).toBeNull();
	expect(queryByText('3MB/s')).toBeNull();
	expect(queryByText(/残り約/)).toBeNull();
});
