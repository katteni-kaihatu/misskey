/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { StoryObj } from '@storybook/vue3';
import { userDetailed } from '../../.storybook/fakes.js';
import MkAgentAvatar from './MkAgentAvatar.vue';

export const Agent = {
	render(args) {
		return {
			components: { MkAgentAvatar },
			setup: () => ({ args }),
			template: '<MkAgentAvatar style="width: 58px; height: 58px" v-bind="args"/>',
		};
	},
	args: { user: userDetailed(), agent: { id: 'sample', icon: '🪐', name: 'Muse' }, mock: true },
	parameters: { layout: 'centered' },
} satisfies StoryObj<typeof MkAgentAvatar>;
