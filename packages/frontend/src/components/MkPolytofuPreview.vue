<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<article :class="$style.card">
	<div :class="$style.brand">
		<img src="/client-assets/polytofu/logo.webp" :alt="i18n.ts.polytofuSiteName" width="422" height="90"/>
	</div>
	<template v-if="profile">
		<a :class="$style.profile" :href="summary.url" target="_blank" rel="nofollow noopener">
			<div :class="$style.avatar" aria-hidden="true">
				{{ initial(summary.title) }}
				<img v-if="showImages && profile.avatar" :src="profile.avatar" alt="" width="44" height="44" loading="lazy" @error="hideFailedImage"/>
			</div>
			<div :class="$style.identity">
				<h3 :class="$style.title">{{ summary.title }}</h3>
				<p v-if="summary.title !== '@' + profile.username" :class="$style.handle">@{{ profile.username }}</p>
			</div>
		</a>
		<p v-if="summary.description" :class="[$style.description, $style.bio]">{{ summary.description }}</p>
		<section v-if="profile.items.length || profile.hasMoreItems || profile.totalItems === 0" :class="$style.works">
			<template v-if="profile.items.length">
				<h4 :class="$style.worksTitle">{{ i18n.ts.polytofuPublicItems }} <span v-if="profile.totalItems != null">{{ profile.totalItems }}</span></h4>
				<ul :class="$style.workList" role="list">
					<li v-for="work in profile.items" :key="work.url">
						<a :class="[$style.workLink, { [$style.textOnly]: !showWorkImages }]" :href="work.url" target="_blank" rel="nofollow noopener">
							<span v-if="showWorkImages" :class="$style.workImage" aria-hidden="true">
								<img v-if="work.thumbnail" :src="work.thumbnail" alt="" loading="lazy" @error="hideFailedImage"/>
							</span>
							<span :class="$style.workTitle">{{ work.title }}</span>
						</a>
					</li>
				</ul>
			</template>
			<p v-else-if="profile.totalItems === 0" :class="$style.empty">{{ i18n.ts.polytofuNoPublicItems }}</p>
			<a v-if="profile.hasMoreItems" :class="$style.more" :href="summary.url" target="_blank" rel="nofollow noopener">{{ i18n.ts.polytofuViewAllItems }}</a>
		</section>
	</template>
	<template v-else-if="item">
		<a :class="$style.feature" :href="summary.url" target="_blank" rel="nofollow noopener">
			<span v-if="showImages && summary.thumbnail" :class="$style.featureImage">
				<img :src="summary.thumbnail" alt="" loading="lazy" @error="hideFailedImage"/>
			</span>
			<div :class="$style.featureText">
				<span v-if="item.category" :class="$style.category">{{ item.category }}</span>
				<h3 :class="$style.title">{{ summary.title }}</h3>
				<p v-if="summary.description" :class="$style.description">{{ summary.description }}</p>
			</div>
			<i class="ti ti-chevron-right" aria-hidden="true"></i>
		</a>
		<footer v-if="item.author || item.license" :class="$style.footer">
			<a v-if="item.author" :class="$style.author" :href="item.author.url" target="_blank" rel="nofollow noopener">
				<div :class="$style.avatar" aria-hidden="true">
					{{ initial(item.author.name) }}
					<img v-if="showImages && item.author.avatar" :src="item.author.avatar" alt="" width="22" height="22" loading="lazy" @error="hideFailedImage"/>
				</div>
				<span :class="$style.authorName">{{ item.author.name }}</span>
				<span :class="$style.handle">@{{ item.author.username }}</span>
			</a>
			<span v-if="item.license" :class="$style.license">{{ item.license }}</span>
		</footer>
	</template>
</article>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { SummalyResult } from '@misskey-dev/summaly';
import type { PolytofuItemPreview, PolytofuUserPreview } from 'misskey-js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

const props = defineProps<{
	summary: Pick<SummalyResult, 'url' | 'title' | 'description' | 'thumbnail' | 'sensitive'>;
	profile?: PolytofuUserPreview;
	item?: PolytofuItemPreview;
}>();

const showImages = computed(() => !props.summary.sensitive && !prefer.s.dataSaver.urlPreviewThumbnail);
const showWorkImages = computed(() => showImages.value && props.profile?.items.some(work => work.thumbnail));

function initial(name: string | null): string {
	return Array.from(name?.replace(/^@/, '') ?? '')[0]?.toUpperCase() ?? '';
}

function hideFailedImage(event: Event): void {
	if (event.currentTarget instanceof HTMLImageElement) event.currentTarget.hidden = true;
}
</script>

<style lang="scss" module>
.card {
	--brand-width: 88px;
	position: relative;
	container-type: inline-size;
	overflow: clip;
	border: 1px solid var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fg);
	font-size: 14px;
	line-height: 1.45;
	text-align: start;

	a {
		color: inherit;
		text-decoration: none;

		&:focus-visible {
			outline: 2px solid var(--MI_THEME-fgHighlighted);
			outline-offset: -2px;
		}
	}

	img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;

		&[hidden] { display: none; }
	}
}

.brand {
	position: absolute;
	inset: 0 0 auto auto;
	z-index: 1;
	width: calc(var(--brand-width) + 16px);
	box-sizing: border-box;
	padding: 5px 8px;
	border-bottom-left-radius: 8px;
	// The original wordmark is dark, so it needs a light surface in every theme.
	background: white;
	pointer-events: none;

	img {
		height: auto;
		object-fit: contain;
	}
}

.profile,
.feature {
	display: flex;
	align-items: center;
	gap: 10px;
	padding: 10px 12px;

	&:hover .title { text-decoration: underline; }
}

.profile { padding-inline-end: calc(var(--brand-width) + 24px); }

.avatar {
	position: relative;
	flex: none;
	display: grid;
	place-items: center;
	width: 44px;
	height: 44px;
	overflow: hidden;
	border-radius: 50%;
	background: var(--MI_THEME-panelHighlight);
	font-size: 17px;
	font-weight: 700;

	img { position: absolute; inset: 0; }
}

.identity,
.featureText { min-width: 0; }

.title,
.description,
.workTitle {
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	overflow: hidden;
	overflow-wrap: anywhere;
}

.title {
	margin: 0;
	color: var(--MI_THEME-fgHighlighted);
	font-size: 15px;
	font-weight: 700;
	line-height: 1.3;
}

.handle,
.authorName,
.license {
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}

.handle {
	margin: 0;
	font-size: 12px;
}

.description {
	margin: 2px 0 0;
	font-size: 13px;
}

.bio { margin: 0 12px 10px; }

.works {
	padding: 10px 12px 12px;
	border-top: 1px solid var(--MI_THEME-divider);
}

.worksTitle,
.empty {
	margin: 0;
	font-size: 12px;
}

.worksTitle {
	margin-bottom: 8px;

	span {
		margin-inline-start: 3px;
		font-variant-numeric: tabular-nums;
	}
}

.workList {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 76px), 1fr));
	gap: 10px 8px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.workLink {
	display: flex;
	flex-direction: column;
	gap: 5px;
	height: 100%;
	border-radius: 8px;

	&:hover {
		background: var(--MI_THEME-panelHighlight);
		text-decoration: underline;
	}
}

.workImage,
.featureImage {
	flex: none;
	aspect-ratio: 1;
	overflow: hidden;
	border-radius: 8px;
	background: var(--MI_THEME-panelHighlight);
}

.workTitle {
	padding: 0 2px 3px;
	color: var(--MI_THEME-fgHighlighted);
	font-size: 12px;
	font-weight: 600;
	line-height: 1.35;
}

.textOnly {
	justify-content: center;
	min-height: 44px;
	box-sizing: border-box;
	padding: 4px 5px;
	background: var(--MI_THEME-panelHighlight);
}

.more {
	display: inline-flex;
	align-items: center;
	min-height: 44px;
	padding: 0 4px;
	border-radius: 6px;
	font-size: 12px;

	&:hover { text-decoration: underline; }
}

.featureImage { width: 80px; }
.featureText { flex: 1; padding-top: 24px; }
.category { font-size: 11px; }

.footer {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 0 8px;
	padding: 0 12px 6px;
}

.author {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	min-width: 0;
	min-height: 36px;
	max-width: 100%;
	padding: 0 4px;
	border-radius: 6px;

	&:hover { background: var(--MI_THEME-panelHighlight); }

	.avatar { width: 22px; height: 22px; font-size: 11px; }
}

.authorName {
	color: var(--MI_THEME-fgHighlighted);
	font-size: 13px;
	font-weight: 600;
}

.license {
	max-width: 100%;
	margin-inline-start: auto;
	font-size: 12px;
}

@container (max-width: 379px) {
	.brand { width: 88px; }
	.profile { gap: 8px; padding: 9px 94px 9px 10px; }
	.profile .avatar { width: 36px; height: 36px; font-size: 15px; }
	.bio { margin-inline: 10px; }
	.works { padding-inline: 10px; }
	.workList { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 6px; }
	.feature { gap: 8px; padding: 9px 10px; }
	.featureImage { width: 64px; }
	.featureText { padding-top: 22px; }
	.footer { gap: 2px 8px; padding-inline: 8px; }
	.author { min-height: 44px; }
}

@container (max-width: 229px) {
	.brand { width: 80px; }
	.profile { padding-inline-end: 86px; }
	.workList { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.featureImage { width: 52px; }
	.license { margin-inline-start: 6px; }
}
</style>
