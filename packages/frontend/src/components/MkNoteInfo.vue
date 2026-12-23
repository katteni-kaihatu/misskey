<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.info">
	<MkA :to="to"><MkTime :time="createdAt" mode="detail" colored/></MkA>
	<span :class="$style.item"><i :class="icon"></i> {{ i18n.ts._visibility[visibility] }}</span>
	<span v-if="postingClient" :class="$style.item" :title="i18n.ts.postingClient">
		<i class="ti ti-apps" :aria-label="i18n.ts.postingClient" role="img"></i>
		<bdi>{{ postingClient }}</bdi>
	</span>
</div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import type { entities } from 'misskey-js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	to: string;
	createdAt: string;
	visibility: entities.Note['visibility'];
	postingClient?: string;
}>();

const icon = computed(() => ({ public: 'ti ti-world', home: 'ti ti-home', followers: 'ti ti-lock', specified: 'ti ti-mail' })[props.visibility]);
</script>
<style lang="scss" module>
.info {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	gap: .25em .5em;
	margin: 16px 0;
	opacity: .7;
	font-size: .9em;
}

.item {
	border-inline-start: .5px solid var(--MI_THEME-divider);
	padding-inline-start: .5em;
	overflow-wrap: anywhere;
}
</style>
