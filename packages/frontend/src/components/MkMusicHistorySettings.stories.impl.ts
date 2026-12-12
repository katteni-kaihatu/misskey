/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import { http, HttpResponse } from 'msw';
import MkMusicHistorySettings from './MkMusicHistorySettings.vue';

export const Default = {
	render: args => ({ components: { MkMusicHistorySettings }, setup: () => ({ args }), template: '<div style="width: 340px"><MkMusicHistorySettings v-bind="args"/></div>' }),
	args: { lastFmUsername: 'listener' },
	parameters: { msw: { handlers: [http.post('/api/music-history/settings', () => HttpResponse.json({ visibility: 'off', lastFmConfigured: true }))] } },
} satisfies StoryObj<typeof MkMusicHistorySettings>;
