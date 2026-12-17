<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<div class="_panel" :class="$style.link">
				<MkA to="/irodori-lines" :class="$style.walk">
					<img src="/client-assets/irodori-lines/logo.svg" :alt="i18n.ts._irodori.title" width="400" height="116"/>
					<span>{{ i18n.ts._irodori.lead }}</span>
					<strong>{{ i18n.ts._irodori.max }}</strong>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/daily-kana" :title="i18n.ts._dailyKana.lead">
					<img :class="$style.logo" src="/client-assets/daily-kana/logo.webp" :alt="i18n.ts._dailyKana.title" width="1000" height="500"/>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/bubble-game">
					<img :class="$style.logo" src="/client-assets/drop-and-fusion/logo.png" :alt="i18n.ts.bubbleGame" width="1000" height="500"/>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/reversi">
					<img :class="$style.logo" src="/client-assets/reversi/logo.png" :alt="i18n.ts._reversi.reversi" width="1000" height="500"/>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/bubble-challenge" :class="$style.challenge">
					<img src="/client-assets/drop-and-fusion/logo.png" alt="Bubble Game"/>
					<strong>🐘 {{ i18n.ts._bubbleChallenge.title }}</strong>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/elephant-flight" :class="$style.flight">
					<img src="/client-assets/elephant-flight/thumbnail.webp" :alt="i18n.ts._elephantFlight.title" width="1672" height="941" loading="lazy" decoding="async"/>
					<span>{{ i18n.ts._elephantFlight.lead }}</span>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/play/doom" :class="$style.doom">
					<span :class="$style.doomTitle"><i class="ti ti-device-gamepad" aria-hidden="true"></i> {{ i18n.ts._doom.title }}</span>
					<span>{{ i18n.ts._doom.description }}</span>
				</MkA>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';

definePage(() => ({
	title: 'Misskey Games',
	icon: 'ti ti-device-gamepad',
}));
</script>

<style lang="scss" module>
.link:focus-within {
	outline: 2px solid var(--MI_THEME-focus);
	outline-offset: -2px;
}

.logo {
	display: block;
	width: min(100%, 400px);
	height: auto;
	margin: auto;
}

.walk {
	display: grid;
	justify-items: center;
	gap: 8px;
	padding: 22px;
	text-align: center;
	background: radial-gradient(ellipse at 50% 30%, var(--MI_THEME-accentedBg), transparent 74%);
	strong { padding: 5px 14px; background: var(--MI_THEME-buttonBg); border-radius: 16px; font-size: .9em; }
	img { max-width: 100%; height: auto; }
}

.challenge {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	padding: 20px;
	img { max-width: 100%; max-height: 150px; }
}

.doom {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 12px;
	min-height: 160px;
	padding: 20px;
	text-align: center;
}

.doomTitle {
	font-size: 3rem;
	font-weight: 900;
}

.flight {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	padding: 20px;
	img { display: block; width: auto; height: auto; max-width: 100%; max-height: 150px; }
	span { text-align: center; }
}
</style>
