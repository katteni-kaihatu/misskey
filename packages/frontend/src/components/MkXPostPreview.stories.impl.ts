/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { StoryObj } from '@storybook/vue3';
import MkXPostPreview from './MkXPostPreview.vue';

const url = 'https://x.com/threejs/status/2134808917549154665';

export const Video = {
	args: {
		url,
		compact: false,
		interactive: true,
		summary: {
			title: 'Three.js',
			sitename: 'X',
			description: null,
			icon: null,
			thumbnail: null,
			thumbnailStyle: 'summary_large_image',
			activityPub: null,
			fediverseCreator: null,
			player: { url: null, width: null, height: null, allow: [] },
			url,
		},
		post: {
			handle: 'threejs',
			createdAt: 1797813083000,
			media: [{ image: '/static-assets/avatar.png', video: '/url?url=' + encodeURIComponent(url) + '&xVideo=0', alt: '', duration: 23 }],
		},
	},
} satisfies StoryObj<typeof MkXPostPreview>;

export const Sensitive = {
	args: {
		...Video.args,
		summary: { ...Video.args.summary, sensitive: true },
	},
} satisfies StoryObj<typeof MkXPostPreview>;
