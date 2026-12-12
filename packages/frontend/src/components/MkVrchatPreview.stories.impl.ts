/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { StoryObj } from '@storybook/vue3';
import MkVrchatPreview from './MkVrchatPreview.vue';

const id = 'wrld_4cf554b4-430c-4f8f-b53e-1f294eed230b';

export const World = {
	args: {
		url: `https://vrchat.com/home/world/${id}`,
		summary: {
			url: `https://vrchat.com/home/world/${id}`,
			title: 'The Black Cat', description: 'A place to meet friends.', sitename: 'VRChat',
			thumbnail: null, thumbnailStyle: 'summary_large_image', icon: null,
			player: { url: null, width: null, height: null, allow: [] }, activityPub: null, fediverseCreator: null,
		},
		data: { author: 'spookyghostboo', recommendedCapacity: 40, capacity: 80, favorites: 12345, visits: 1234567 },
	},
	parameters: { layout: 'padded' },
} satisfies StoryObj<typeof MkVrchatPreview>;

export const Instance = {
	args: {
		...World.args,
		url: `https://vrchat.com/home/launch?worldId=${id}&instanceId=10118~region%28use%29`,
		data: { ...World.args.data, instance: { number: '10118', region: 'USE', ageGate: false, group: false } },
	},
} satisfies StoryObj<typeof MkVrchatPreview>;
