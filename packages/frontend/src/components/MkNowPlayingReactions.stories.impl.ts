/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import MkNowPlayingReactions from './MkNowPlayingReactions.vue';

export const Default = {
	render(args) { return { components: { MkNowPlayingReactions }, setup() { return { args }; }, template: '<MkNowPlayingReactions v-bind="args"/>' }; },
	args: { item: {
		user: { id: 'alice', name: null, username: 'alice', host: null, avatarUrl: '/avatar.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'unknown' },
		track: { title: 'Song', artist: 'Artist', album: null, imageUrl: null, url: 'https://www.last.fm/music/Artist/_/Song' },
		listeningId: 'ac43b8ce-560a-4599-9411-22c64801a4cd', reactions: { '🎵': 3 }, myReaction: '🎵',
	} },
	parameters: { layout: 'centered' },
} satisfies StoryObj<typeof MkNowPlayingReactions>;
