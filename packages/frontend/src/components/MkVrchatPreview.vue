<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<article :class="[$style.card, { [$style.withImage]: imageVisible }]">
		<img :class="$style.brand" src="/client-assets/vrchat/logo-outline-white.svg" width="100" height="50" :alt="summary.sitename ?? ''"/>
		<div v-if="imageVisible" :class="$style.visual">
			<img :src="summary.thumbnail!" alt="" loading="lazy" @error="imageFailed = true"/>
		</div>
		<div :class="$style.body">
			<img v-if="imageVisible" :class="$style.backdrop" :src="summary.thumbnail!" alt="" aria-hidden="true" loading="lazy"/>
			<header :class="$style.header">
				<span :class="[$style.kind, { [$style.instance]: room }]">
					<i :class="['ti', room ? 'ti-users' : 'ti-world']" aria-hidden="true"></i>
					{{ room ? i18n.ts._vrchatPreview.instance : i18n.ts._vrchatPreview.world }}
					<template v-if="room">#{{ room.number }}</template>
				</span>
			</header>
			<h3 :class="$style.title" :title="summary.title ?? undefined">{{ summary.title }}</h3>
			<div v-if="data.author" :class="$style.author"><i class="ti ti-user" aria-hidden="true"></i> {{ data.author }}</div>
			<div v-if="room" :class="$style.tags">
				<span>{{ room.group ? i18n.ts._vrchatPreview.groupPublic : i18n.ts._vrchatPreview.public }}</span>
				<span v-if="room.region">{{ room.region }}</span>
				<span v-if="room.ageGate">{{ i18n.ts._vrchatPreview.ageGate }}</span>
			</div>
			<p v-if="summary.description" :class="$style.description" :title="summary.description">{{ summary.description }}</p>
			<div :class="$style.stats">
				<span v-if="data.recommendedCapacity">{{ i18n.tsx._vrchatPreview.recommended({ count: data.recommendedCapacity }) }}</span>
				<span v-if="data.capacity">{{ i18n.tsx._vrchatPreview.capacity({ count: data.capacity }) }}</span>
				<span v-if="!room && (data.visits != null || data.favorites != null)" :class="$style.popularity">
					<span v-if="data.visits != null" :title="i18n.tsx._vrchatPreview.visits({ count: data.visits.toLocaleString() })">
						<span :class="$style.srOnly">{{ i18n.tsx._vrchatPreview.visits({ count: data.visits.toLocaleString() }) }}</span>
						<span aria-hidden="true"><i class="ti ti-eye"></i> {{ compact.format(data.visits) }}</span>
					</span>
					<span v-if="data.favorites != null" :title="i18n.tsx._vrchatPreview.favorites({ count: data.favorites.toLocaleString() })">
						<span :class="$style.srOnly">{{ i18n.tsx._vrchatPreview.favorites({ count: data.favorites.toLocaleString() }) }}</span>
						<span aria-hidden="true"><i class="ti ti-heart"></i> {{ compact.format(data.favorites) }}</span>
					</span>
				</span>
			</div>
			<a :class="$style.action" :href="url" target="_blank" rel="nofollow noopener noreferrer">
				{{ i18n.ts._vrchatPreview.open }}
			</a>
		</div>
	</article>
</div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import type { SummalyResult } from '@misskey-dev/summaly';
import type { VrchatPreview } from 'misskey-js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

const props = defineProps<{
	url: string;
	summary: SummalyResult;
	data: VrchatPreview;
}>();

const room = computed(() => props.data.instance);
const imageFailed = ref(false);
const imageVisible = computed(() => props.summary.thumbnail && !props.summary.sensitive && !imageFailed.value && !prefer.s.dataSaver.urlPreviewThumbnail);
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
</script>

<style lang="scss" module>
.root {
	--vrchat-panel: #10232c;
	--vrchat-fg: #f1fafb;
	--vrchat-accent: #6de6ed;
	--vrchat-border: color-mix(in srgb, var(--vrchat-fg) 22%, transparent);
	--vrchat-logo-width: 92px;
	container-type: inline-size;
}

.srOnly {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}

.card {
	position: relative;
	display: flex;
	box-sizing: border-box;
	overflow: hidden;
	border: 1px solid var(--vrchat-border);
	border-radius: var(--MI-radius);
	background: var(--vrchat-panel);
	color: var(--vrchat-fg);
	font-size: 14px;
	line-height: 1.4;
}

.withImage {
	min-height: 45cqi;
}

.visual {
	position: relative;
	flex: 0 0 45%;

	img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
}

.body {
	position: relative;
	isolation: isolate;
	overflow: hidden;
	display: flex;
	flex: 1;
	flex-direction: column;
	align-items: flex-start;
	min-width: 0;
	gap: 8px;
	padding: 18px 20px;
	overflow-wrap: anywhere;
}

.backdrop {
	position: absolute;
	z-index: -1;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
	opacity: .14;
	filter: blur(3px);
	mask-image: linear-gradient(to right, black, transparent 95%);
	pointer-events: none;
}

.header, .kind, .action, .stats, .tags {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 6px;
}

.header {
	width: 100%;
	box-sizing: border-box;
	padding-right: var(--vrchat-logo-width);
}

.kind {
	gap: 5px;
	border-radius: 6px;
	border: 1px solid var(--vrchat-border);
	padding: 4px 8px;
	background: color-mix(in srgb, var(--vrchat-fg) 12%, transparent);
	font-size: 12px;
	font-weight: bold;
	line-height: 1.2;
}

.instance {
	background: var(--vrchat-accent);
	color: var(--vrchat-panel);
	border-color: transparent;
}

.brand {
	position: absolute;
	z-index: 1;
	top: 0;
	right: 0;
	width: var(--vrchat-logo-width);
	height: auto;
	border-bottom-left-radius: 12px;
	background: color-mix(in srgb, var(--vrchat-accent) 14%, var(--vrchat-panel));
}

.title, .description {
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	overflow: hidden;
	margin: 0;
}

.title {
	font-size: 1.35em;
	line-height: 1.35;
}

.description {
	font-size: .9em;
	line-height: 1.55;
	white-space: pre-line;
}

.author {
	max-width: 100%;
	font-size: .83em;
	opacity: .83;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.tags span {
	border-radius: 5px;
	padding: 2px 6px;
	background: color-mix(in srgb, var(--vrchat-accent) 15%, transparent);
	font-size: .85em;
}

.stats {
	margin-top: auto;
	gap: 4px 12px;
	font-size: .83em;
	font-variant-numeric: tabular-nums;
}

.popularity {
	display: inline-flex;
	gap: inherit;
	white-space: nowrap;
}

.action {
	align-self: stretch;
	justify-content: center;
	margin-top: 4px;
	min-height: 44px;
	box-sizing: border-box;
	padding: 7px 10px;
	font-size: .85em;
	font-weight: bold;
	background: var(--vrchat-fg);
	color: var(--vrchat-panel);
	border-radius: 999px;

	&:hover {
		opacity: .85;
		text-decoration: none;
	}

	&:focus-visible {
		outline: 2px solid var(--vrchat-accent);
		outline-offset: 2px;
	}
}

@container (min-width: 700px) {
	.description { -webkit-line-clamp: 4; }
}

@container (max-width: 640px) {
	.card { --vrchat-logo-width: 80px; }
	.body { padding: 16px; gap: 6px; }
	.title { font-size: 1.2em; }
	.description { font-size: .83em; line-height: 1.4; }
	.action { margin-top: 0; }
}

@container (max-width: 560px) {
	.card { --vrchat-logo-width: 68px; }
	.kind { font-size: 11px; padding: 3px 6px; }
	.description { -webkit-line-clamp: 1; }
	.stats { gap: 3px 8px; }
}

@container (max-width: 480px) {
	.description { display: none; }
	.kind > i { display: none; }
}

@container (max-width: 420px) {
	.card { --vrchat-logo-width: 60px; font-size: 12px; }
	.visual { flex-basis: 35%; }
	.body { padding: 10px 12px; gap: 5px; }
	.brand { border-bottom-left-radius: 8px; }
	.kind { padding: 2px 6px; font-size: 10px; }
	.title { -webkit-line-clamp: 1; }
	.stats { column-gap: 5px; }
	.action { min-height: 40px; }
}

@container (max-width: 320px) {
	.body { padding: 8px; gap: 4px; }
}
</style>
