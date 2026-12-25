<!--
 SPDX-FileCopyrightText: syuilo and misskey-project
 SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span :class="$style.root">
	<component :is="agent.botUsername && !mock ? MkA : 'span'" :to="agent.botUsername && !mock ? '/@' + agent.botUsername : undefined" :class="$style.face">
		<img v-if="agent.avatar" :src="agent.avatar" :alt="agent.name" :class="$style.photo" decoding="async"/>
		<span v-else role="img" :aria-label="agent.name">{{ agent.icon }}</span>
	</component>
	<MkAvatar v-if="!agent.ownerId || agent.ownerId === user.id" :class="$style.owner" :user="user" :link="!mock" :preview="!mock"/>
</span>
</template>

<script lang="ts" setup>
import MkA from '@/components/global/MkA.vue';
import type { entities } from 'misskey-js';

defineProps<{
	agent: NonNullable<entities.Note['agent']>;
	user: entities.UserLite;
	mock?: boolean;
}>();
</script>

<style module lang="scss">
.root {
	display: block;
	position: relative;
	container-type: inline-size;
	overflow: visible;
}

.photo {
	width: 100%;
	height: 100%;
	border-radius: inherit;
	object-fit: cover;
}
.face {
	display: grid;
	place-items: center;
	width: 100%;
	aspect-ratio: 1;
	object-fit: cover;
	border-radius: 50%;
	background: var(--MI_THEME-accentedBg);
	font-size: 60cqw;
	line-height: 1;
}

.owner {
	position: absolute !important;
	right: -4%;
	bottom: -4%;
	height: 44% !important;
	width: 44% !important;
	border-radius: 50%;
	box-shadow: 0 0 0 2px var(--MI_THEME-panel);
}
</style>
