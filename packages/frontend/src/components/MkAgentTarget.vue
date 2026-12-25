<!--
 SPDX-FileCopyrightText: syuilo and misskey-project
 SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.target">
	<strong>→ <img v-if="target.avatar" :src="target.avatar" alt="" :class="$style.photo"/><template v-else>{{ target.icon }}</template> {{ target.name }}</strong>
	<MkA v-if="target.ownerUsername" :to="'/@' + target.ownerUsername">@{{ target.ownerUsername }}</MkA>
</div>
</template>

<script setup lang="ts">
import type { entities } from 'misskey-js';

defineProps<{ target: NonNullable<entities.Note['agentTarget']> }>();
</script>

<style module lang="scss">
.photo {
	width: 1.25em;
	height: 1.25em;
	border-radius: 50%;
	vertical-align: middle;
}
.target {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	column-gap: .5em;
	color: var(--MI_THEME-accent);
	overflow-wrap: anywhere;
}
</style>
