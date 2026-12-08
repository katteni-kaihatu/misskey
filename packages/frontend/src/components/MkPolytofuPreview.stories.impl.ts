/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import MkPolytofuPreview from './MkPolytofuPreview.vue';

const profileUrl = 'https://polytofu.com/users/zozokasu';
const tool = {
	url: 'https://polytofu.com/items/065iy85n3kqv8kdo6ehy',
	title: 'デスクトップ用筆談ツール',
	thumbnail: 'https://img.polytofu.com/items/065iy85n3kqv8kdo6ehy/images/0halom4cu7p988zsd09q/ffesu4pclb2xv8osuhvd/w320.webp',
};

export const Profile = {
	render(args) {
		return {
			components: { MkPolytofuPreview },
			setup() { return { args }; },
			template: '<div style="width: 320px; max-width: 100%"><MkPolytofuPreview v-bind="args"/></div>',
		};
	},
	args: {
		summary: { url: profileUrl, title: 'Zozokasu', description: '主にResoniteやVRChatで活動しています。', thumbnail: null },
		profile: {
			username: 'zozokasu',
			avatar: 'https://img.polytofu.com/users/3vzibu6asrmo210bvs8l/avatar/wo027d04dc3pt97wl3y7/w256.webp',
			items: [tool],
			totalItems: 1,
			hasMoreItems: false,
		},
	},
	parameters: { layout: 'centered' },
} satisfies StoryObj<typeof MkPolytofuPreview>;

export const Item = {
	...Profile,
	args: {
		summary: { url: tool.url, title: tool.title, description: '頭の上のフキダシにテキストを表示できるようにするチャットツールです。', thumbnail: tool.thumbnail },
		item: {
			category: 'ツール',
			license: 'MIT License',
			author: { url: profileUrl, username: 'zozokasu', name: 'Zozokasu', avatar: null },
		},
	},
} satisfies StoryObj<typeof MkPolytofuPreview>;
