/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import { http, HttpResponse } from 'msw';
import MkMusicHistoryFeed from './MkMusicHistoryFeed.vue';
import { entry } from './MkMusicHistoryItem.stories.impl.js';

export const Default = {
	render: args => ({ components: { MkMusicHistoryFeed }, setup: () => ({ args }), template: '<div class="_panel" style="width: 340px"><MkMusicHistoryFeed v-bind="args"/></div>' }),
	args: { mode: 'global' }, parameters: { msw: { handlers: [http.post('/api/music-history/list', () => HttpResponse.json([entry]))] } },
} satisfies StoryObj<typeof MkMusicHistoryFeed>;
export const Empty = { ...Default, parameters: { msw: { handlers: [http.post('/api/music-history/list', () => HttpResponse.json([]))] } } } satisfies StoryObj<typeof MkMusicHistoryFeed>;
