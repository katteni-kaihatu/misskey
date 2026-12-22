/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { StoryObj } from '@storybook/vue3';
import { file } from '../../.storybook/fakes.js';
import MkMediaBanner from './MkMediaBanner.vue';

const media = {
	...file(),
	name: 'ubuntu-26.04.1-live-server-amd64.iso',
	type: 'application/octet-stream',
	url: '/example.iso',
	size: 2.5 * 1024 ** 3,
	thumbnailUrl: null,
	properties: {},
};

export const Default = {
	args: { media },
} satisfies StoryObj<typeof MkMediaBanner>;

export const Narrow = {
	...Default,
	decorators: [() => ({ template: '<div style="width: 240px"><story/></div>' })],
} satisfies StoryObj<typeof MkMediaBanner>;

export const UnknownSize = {
	args: { media: { ...media, size: 0 } },
} satisfies StoryObj<typeof MkMediaBanner>;
