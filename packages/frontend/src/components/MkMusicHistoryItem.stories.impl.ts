/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import type { MusicHistoryListResponse } from 'misskey-js/entities.js';
import MkMusicHistoryItem from './MkMusicHistoryItem.vue';
import { userLite } from '../../.storybook/fakes.js';

export const entry = {
	id: 'music-history-example', playedAt: new Date().toISOString(), user: userLite('listener', 'listener', null, '音楽を聴いている人'),
	track: { title: '夜明けの散歩道', artist: 'サンプルアーティスト', album: 'Morning', imageUrl: null, url: 'https://www.last.fm/music/example' },
	visibility: 'public', reactions: { '🎵': 3, '❤': 2 }, myReaction: null,
} satisfies MusicHistoryListResponse[number];
export const Default = {
	render: args => ({ components: { MkMusicHistoryItem }, setup: () => ({ args }), template: '<div class="_panel" style="width: 340px"><MkMusicHistoryItem v-bind="args"/></div>' }),
	args: { entry }, parameters: { layout: 'centered' },
} satisfies StoryObj<typeof MkMusicHistoryItem>;
export const Followers = { ...Default, args: { entry: { ...entry, visibility: 'followers', myReaction: '❤' } } } satisfies StoryObj<typeof MkMusicHistoryItem>;
export const Widget = { ...Default, args: { entry, iconOnly: true } } satisfies StoryObj<typeof MkMusicHistoryItem>;
