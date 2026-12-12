/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import locales from 'i18n';
import { updateI18n } from '@/i18n.js';
import MkVrchatPreview from '@/components/MkVrchatPreview.vue';
import { World, Instance } from '@/components/MkVrchatPreview.stories.impl.js';
import { preferState } from '../setup.unit.js';

beforeAll(() => updateI18n(locales['ja-JP']));
afterEach(cleanup);

describe('VRChat previews', () => {
	test('shows world metadata and a link to the posted URL', () => {
		const view = render(MkVrchatPreview, { props: World.args });
		const logo = view.getByRole('img', { name: 'VRChat' });
		expect(logo.getAttribute('src')).toBeTruthy();
		expect(Number(logo.getAttribute('width'))).toBe(2 * Number(logo.getAttribute('height')));
		expect(view.getByText('The Black Cat')).toBeTruthy();
		expect(view.getByText('推奨40人')).toBeTruthy();
		expect(view.getByText('定員80人')).toBeTruthy();
		expect(view.getByRole('link', { name: 'Webで開く' }).getAttribute('href')).toBe(World.args.url);
	});

	test('keeps the instance link and never infers occupancy', () => {
		const view = render(MkVrchatPreview, { props: Instance.args });
		expect(view.getByText(/#10118/)).toBeTruthy();
		expect(view.getByText('USE')).toBeTruthy();
		expect(view.queryByText(/0\/80/)).toBeNull();
		expect(view.getByRole('link', { name: 'Webで開く' }).getAttribute('href')).toBe(Instance.args.url);
	});

	test('respects sensitive and data saver settings and hides failed thumbnails', async () => {
		const saved = preferState.dataSaver;
		const summary = { ...World.args.summary, thumbnail: '/preview.webp' };
		try {
			preferState.dataSaver = { urlPreviewThumbnail: true };
			const hidden = render(MkVrchatPreview, { props: { ...World.args, summary } });
			expect(hidden.container.querySelector('img[alt=""]')).toBeNull();
			expect(hidden.getByRole('img', { name: 'VRChat' })).toBeTruthy();
			preferState.dataSaver = { urlPreviewThumbnail: false };
			const view = render(MkVrchatPreview, { props: { ...World.args, summary: { ...summary, sensitive: true } } });
			expect(view.container.querySelector('img[alt=""]')).toBeNull();
			await view.rerender({ summary });
			await fireEvent.error(view.container.querySelector('img[alt=""]')!);
			expect(view.container.querySelector('img[alt=""]')).toBeNull();
			expect(view.container.querySelector('img[alt="VRChat"]')).toBeTruthy();
		} finally {
			preferState.dataSaver = saved;
		}
	});
});
