/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { file } from '../../.storybook/fakes.js';
import MkMediaBanner from '@/components/MkMediaBanner.vue';

vi.mock('@/utility/sensitive-file.js', () => ({
	shouldHideFileByDefault: (media: { isSensitive: boolean }) => media.isSensitive,
	canRevealFile: async () => true,
}));

afterEach(cleanup);

const media = { ...file(), name: 'server.iso', type: 'application/octet-stream', size: 2.5 * 1024 ** 3 };

test('displays the file size without changing the download name or URL', () => {
	const { getByRole } = render(MkMediaBanner, { props: { media } });
	const link = getByRole('link');
	expect(link.textContent).toContain('2.5GB');
	expect(link.getAttribute('download')).toBe(media.name);
	expect(link.getAttribute('href')).toBe(media.url);
});

test('omits the size for remote links with unknown size', () => {
	const { getByRole } = render(MkMediaBanner, { props: { media: { ...media, size: 0 } } });
	expect(getByRole('link').textContent?.trim()).toBe(media.name);
});

test('keeps the size hidden until the attachment is revealed', async () => {
	const { container, queryByText, findByText } = render(MkMediaBanner, { props: { media: { ...media, isSensitive: true } } });
	expect(queryByText('2.5GB')).toBeNull();
	await fireEvent.click(container.querySelector('b')!);
	expect(await findByText('2.5GB')).toBeTruthy();
});
