<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<article :class="[$style.card, { [$style.compact]: compact }]" @click.stop>
	<header :class="$style.header">
		<a :class="$style.author" :href="`https://x.com/${post.handle}`" target="_blank" rel="nofollow noopener noreferrer">
			<img v-if="summary.icon && !hideImages" :class="$style.avatar" :src="summary.icon" alt="" loading="lazy"/>
			<span :class="$style.identity">
				<strong :class="$style.name" :title="summary.title ?? undefined">{{ summary.title }}</strong>
				<span :class="$style.handle">@{{ post.handle }}</span>
			</span>
		</a>
		<i class="ti ti-brand-x" :class="$style.brand" aria-hidden="true"></i>
	</header>
	<a v-if="summary.description" :class="$style.text" :href="url" target="_blank" rel="nofollow noopener noreferrer" dir="auto">{{ summary.description }}</a>
	<div v-if="!summary.sensitive && !hideImages && post.media.length" :class="$style.media" :data-count="post.media.length">
		<template v-for="(item, index) in post.media" :key="item.image">
			<video
				v-if="active === index && item.video"
				:class="$style.video" :src="item.video" :poster="item.image"
				autoplay playsinline controls preload="none" :aria-label="item.alt || i18n.ts.video"
				@error="failed.add(index); active = null"
			></video>
			<button
				v-else-if="interactive && item.video && !failed.has(index)"
				type="button" class="_button" :class="$style.frame" :aria-label="i18n.ts.enablePlayer"
				@click="active = index"
			>
				<img :class="$style.image" :src="item.image" :alt="item.alt" loading="lazy"/>
				<span :class="$style.play"><i class="ti ti-player-play" aria-hidden="true"></i></span>
				<span v-if="item.duration" :class="$style.duration">{{ durationLabel(item.duration) }}</span>
			</button>
			<a v-else :class="$style.frame" :href="url" target="_blank" rel="nofollow noopener noreferrer">
				<img :class="$style.image" :src="item.image" :alt="item.alt || i18n.ts.openInNewTab" loading="lazy"/>
				<span v-if="failed.has(index)" :class="$style.duration">{{ i18n.ts.cannotLoad }}</span>
			</a>
		</template>
	</div>
	<footer :class="$style.footer">
		<a :href="url" target="_blank" rel="nofollow noopener noreferrer">
			<time v-if="post.createdAt" :datetime="new Date(post.createdAt).toISOString()">{{ new Date(post.createdAt).toLocaleString() }}</time>
			<span v-else>{{ summary.sitename }}</span>
		</a>
		<span v-if="summary.sensitive">{{ i18n.ts.sensitive }}</span>
	</footer>
</article>
</template>

<script lang="ts" setup>
import { computed, onDeactivated, ref } from 'vue';
import type { SummalyResult } from '@misskey-dev/summaly';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

export type XPost = {
	handle: string;
	createdAt: number | null;
	media: { image: string; video: string | null; alt: string; duration: number | null }[];
};

defineProps<{
	summary: SummalyResult;
	post: XPost;
	url: string;
	compact: boolean;
	interactive: boolean;
}>();

const hideImages = computed(() => prefer.s.dataSaver.urlPreviewThumbnail);
const active = ref<number | null>(null);
const failed = ref(new Set<number>());

function durationLabel(seconds: number): string {
	return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

onDeactivated(() => {
	active.value = null;
});
</script>

<style lang="scss" module>
.card {
	box-sizing: border-box;
	min-width: 0;
	border: 1px solid var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
	padding: 14px 16px 12px;
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: 10px;
	text-align: start;
	font-size: 14px;
	line-height: 1.45;
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fg);
}

.header, .author, .footer {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
}

.author {
	min-width: 0;
}

.avatar {
	width: 40px;
	height: 40px;
	border-radius: 50%;
	flex: none;
}

.identity {
	display: grid;
	min-width: 0;
}

.name, .handle {
	white-space: nowrap;
	text-overflow: ellipsis;
	overflow: hidden;
}

.brand {
	font-size: 22px;
	align-self: flex-start;
}

.handle, .footer {
	font-size: 0.9em;
	color: color-mix(in srgb, var(--MI_THEME-fg) 80%, transparent);
}

.text {
	white-space: pre-wrap;
	overflow-wrap: anywhere;
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 10;
	overflow: hidden;
	line-height: 1.55;

	&:hover {
		text-decoration: none;
	}
}

.media {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 2px;
	border-radius: 10px;
	overflow: clip;
	background: var(--MI_THEME-bg);

	&[data-count="1"], &[data-count="3"] > :first-child {
		grid-column: 1 / -1;
	}

	&[data-count="1"] {
		grid-template-columns: minmax(0, 1fr);
	}
}

.frame {
	display: grid;
	position: relative;
	width: 100%;
	min-height: 72px;
	place-items: center;
	background: var(--MI_THEME-bg);

	&:focus-visible {
		outline-offset: -3px;
	}

	&:hover .play {
		transform: scale(1.08);
	}
}

.image, .video {
	width: 100%;
	display: block;
	max-height: 380px;
	object-fit: contain;
}

.media:not([data-count="1"]) .image {
	aspect-ratio: 16 / 9;
	object-fit: cover;
}

.video {
	aspect-ratio: 16 / 9;
	background: var(--MI_THEME-bg);
}

.play, .duration {
	position: absolute;
	color: var(--MI_THEME-fgHighlighted);
	background: color-mix(in srgb, var(--MI_THEME-panel) 92%, transparent);
}

.play {
	display: grid;
	place-items: center;
	width: 48px;
	height: 48px;
	border-radius: 50%;
	font-size: 22px;
	border: 1px solid var(--MI_THEME-divider);
}

.duration {
	bottom: 8px;
	right: 8px;
	padding: 2px 6px;
	border-radius: 5px;
	font-size: 12px;
	font-variant-numeric: tabular-nums;
}

.compact {
	padding: 10px;
	gap: 6px;

	.text {
		-webkit-line-clamp: 3;
	}

	.image {
		max-height: 150px;
	}
}
</style>
