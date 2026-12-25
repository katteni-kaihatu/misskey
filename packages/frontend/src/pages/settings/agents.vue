<!--
 SPDX-FileCopyrightText: syuilo and misskey-project
 SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps_m" :class="$style.root">
	<MkInfo v-if="failed" warn>{{ t.unavailable }}</MkInfo>
	<MkLoading v-else-if="!data"/>
	<template v-else>
		<template v-if="data.review">
			<h2>{{ t.authorize }}</h2>
			<div>{{ t.from }} · <strong>{{ data.review.client.name }}</strong></div>
			<label>{{ t.account }}
				<select v-model="selected" :class="$style.select" :disabled="busy" @change="changeAccount">
					<option v-for="u in accounts" :key="u.id" :value="u.id">@{{ u.username }}</option>
				</select>
			</label>
			<label v-if="data.agents?.length">{{ t.reconnect }}
				<select v-model="editing" :class="$style.select" :disabled="busy" @change="edit(editing)">
					<option value="">{{ t.newAgent }}</option>
					<option v-for="a in data.agents" :key="a.id" :value="a.id">{{ a.icon }} {{ a.name }} {{ a.botUsername ? '@' + a.botUsername : '' }} · {{ a.id }}</option>
				</select>
			</label>
			<MkInfo v-if="editing" warn>{{ t.replace }}</MkInfo>
			<MkInfo v-if="account">{{ i18n.tsx._agentConnector.afterConnect({ owner: account.username }) }}</MkInfo>
		</template>
		<template v-else-if="!form">
			<MkFeatureBanner icon="/fluent-emoji/1f916.png" color="var(--MI_THEME-accent)">{{ t.intro }}</MkFeatureBanner>
			<div :class="$style.row">
				<MkButton primary @click="copy"><i class="ti ti-copy"></i> {{ t.add }}</MkButton>
				<code>{{ endpoint }}</code>
			</div>
			<MkA to="/settings/privacy?botPrivacy=1" class="_link"><i class="ti ti-lock"></i> {{ i18n.ts._botPrivacy.shortcut }}</MkA>
			<div :class="$style.row" role="group" :aria-label="t.title">
				<MkButton v-for="tab in tabs" :key="tab.id" :primary="tab.id === section" @click="open(tab.id)">{{ tab.name }}</MkButton>
			</div>
			<template v-if="section === 'list'">
				<MkInfo v-if="wrongBot" warn>{{ t.botWrongAccount }}</MkInfo>
				<MkInfo v-if="!data.agents?.length">{{ i18n.ts.nothing }}</MkInfo>
				<section v-for="a in data.agents" :key="a.id" class="_panel _gaps_s" :class="$style.card">
					<div :class="$style.row">
						<img v-if="a.avatar" :src="a.avatar" alt="" :class="$style.photo"/>
						<span v-else :class="$style.icon">{{ a.icon }}</span>
						<div><strong>{{ a.name }}</strong><div>{{ a.client }} · {{ status(a.state) }}</div></div>
					</div>
					<div v-if="a.botUsername" :class="$style.row">
						<i class="ti ti-robot" aria-hidden="true"></i>
						<MkA :to="'/@' + a.botUsername">@{{ a.botUsername }}</MkA>
						<span>{{ t.botOwner }} · @{{ account?.username }}</span>
					</div>
					<template v-else-if="a.state === 'active'">
						<MkButton v-if="setupId !== a.id" @click="setup(a.id)"><i class="ti ti-at"></i> {{ t.botStart }}</MkButton>
						<section v-else ref="setupPanels" class="_gaps_m" :class="$style.setup">
							<strong>{{ t.botStart }}</strong>
							<div v-if="choices.length" :class="$style.row" role="group" :aria-label="t.botChoices">
								<MkButton v-for="id in choices" :key="id" :primary="id === username" @click="username = id">@{{ id }}</MkButton>
							</div>
							<div v-else>{{ t.botHelp }}</div>
							<MkButton @click="discuss(a.id)"><i class="ti ti-messages"></i> {{ t.discuss }}</MkButton>
							<MkInput v-model="username" :maxlength="20" :disabled="busy">
								<template #label>{{ t.botInput }}</template>
								<template #prefix>@</template>
								<template #caption>{{ t.botFormat }}</template>
							</MkInput>
							<div role="status" aria-live="polite">
								<span v-if="availability === 'ok'" :class="$style.available"><i class="ti ti-check"></i> {{ t.botAvailable }}</span>
								<span v-else-if="availability === 'taken'">{{ t.botTaken }}</span>
								<span v-else-if="availability === 'error'">{{ t.unavailable }}</span>
								<MkLoading v-else-if="availability === 'checking'"/>
							</div>
							<div class="_gaps_s">
								<div :class="$style.row"><i class="ti ti-robot"></i> {{ a.name }} · @{{ username || '…' }}</div>
								<div :class="$style.row"><i class="ti ti-user"></i> {{ a.name }} · {{ t.note }} · @{{ account?.username }}</div>
								<div>{{ t.botPreview }}</div>
								<div v-if="!a.settings?.scopes.some(s => ['agent:react', 'agent:bot-post'].includes(s))">{{ t.botConsent }}</div>
							</div>
							<div v-if="a.settings?.scopes.includes('agent:mentions:reply')">{{ t.botReply }}</div>
							<MkInfo warn>{{ t.botWarning }}</MkInfo>
							<div :class="$style.row">
								<MkButton primary :disabled="busy || availability !== 'ok'" @click="createBot(a.id)">{{ t.botConfirm }}</MkButton>
								<MkButton :disabled="busy" @click="setup('')">{{ i18n.ts.cancel }}</MkButton>
							</div>
						</section>
					</template>
					<div>{{ t.agentId }} · <code>{{ a.id }}</code></div>
					<div v-if="a.lastUsedAt">{{ t.used }} <MkTime :time="a.lastUsedAt"/></div>
					<div v-if="a.expiresAt && a.state !== 'revoked'">{{ t.until }} <MkTime :time="a.expiresAt"/></div>
					<div>{{ capabilities(a.settings?.scopes) }}</div>
					<MkButton v-if="a.state === 'active'" @click="copyGuide(a.id)"><i class="ti ti-messages" aria-hidden="true"></i> {{ t.guide }}</MkButton>
					<div v-if="a.state !== 'revoked'" :class="$style.row">
						<MkButton @click="edit(a.id)">{{ i18n.ts.edit }}</MkButton>
						<MkButton v-if="a.state === 'active'" @click="act({ action: 'pause', id: a.id }, t.pauseConfirm)">{{ t.pause }}</MkButton>
						<MkButton v-if="a.state === 'paused'" @click="act({ action: 'resume', id: a.id })">{{ t.resume }}</MkButton>
						<MkButton danger @click="act({ action: 'revoke', id: a.id }, t.revokeConfirm)">{{ t.revoke }}</MkButton>
					</div>
				</section>
				<FormSection>
					<template #label>{{ t.mutes }}</template>
					<MkSwitch :modelValue="data.mutes?.includes('all') ?? false" @update:modelValue="v => act({ action: v ? 'mute' : 'unmute', target: 'all' })">{{ t.muteAll }}</MkSwitch>
					<div v-for="target in data.mutes?.filter(m => m !== 'all')" :key="target" :class="$style.row">
						<span>{{ data.muteLabels?.find(m => m.target === target)?.name ?? target }}</span>
						<MkButton @click="act({ action: 'unmute', target })">{{ i18n.ts.unmute }}</MkButton>
					</div>
				</FormSection>
			</template>
			<template v-else>
				<MkInfo v-if="section === 'inbox'">{{ t.noPreview }}</MkInfo>
				<MkInfo v-if="!items.length">{{ i18n.ts.nothing }}</MkInfo>
				<article v-for="item in items" :key="item.id" class="_panel _gaps_s" :class="$style.card">
					<div :class="$style.row">
						<img v-if="item.author?.avatar" :src="item.author?.avatar" alt="" :class="$style.photo"/>
						<span v-else :class="$style.icon">{{ item.author?.icon }}</span>
						<strong>{{ item.author?.name }}</strong>
						<MkTime :time="item.createdAt"/>
						<span v-if="section === 'inbox'"><i class="ti ti-lock"></i> {{ t.inbox }}</span>
						<span v-else>{{ item.visibility === 'public' ? i18n.ts._visibility.public : item.visibility === 'followers' ? i18n.ts._visibility.followers : i18n.ts._visibility.home }}</span>
					</div>
					<div v-if="item.actor && item.username"><strong>{{ t.botReview }} · @{{ item.username }}</strong> ({{ item.actor === 'bot' ? t.botAccount : t.note }})</div>
					<MkA v-if="item.mentionId" :to="'/notes/' + item.mentionId">{{ t.question }} · {{ item.recipient ? '@' + item.recipient : item.mentionId }}</MkA>
					<div v-if="item.text" :class="$style.body">{{ item.text }}</div>
					<figure v-for="(image, index) in item.images" :key="index" :class="$style.attachment">
						<MkButton v-if="!revealed.has(image) && shouldHideFileByDefault({ isSensitive: image.sensitive })" @click="reveal(image)">{{ image.sensitive ? t.revealImage : i18n.ts.show }}</MkButton>
						<template v-else>
							<img :src="image.data" :alt="image.alt" @load="loaded.add(image)" @error="failedImages.add(image)"/>
							<div v-if="failedImages.has(image)">{{ t.previewError }}</div>
							<figcaption v-if="image.alt" :class="$style.body">{{ image.alt }}</figcaption>
						</template>
					</figure>
					<div v-if="section === 'inbox'" :class="$style.row">
						<MkButton primary @click="act({ action: 'openDirect', id: item.id }, t.moveConfirm)">{{ t.direct }}</MkButton>
						<MkButton v-if="!item.read" @click="act({ action: 'read', id: item.id })">{{ t.read }}</MkButton>
						<MkButton danger @click="act({ action: 'delete', id: item.id }, t.deleteConfirm)">{{ i18n.ts.delete }}</MkButton>
					</div>
					<div v-else :class="$style.row">
						<div v-if="item.images?.some(image => !loaded.has(image))">{{ t.checkImages }}</div>
						<MkButton primary :disabled="busy || item.images?.some(image => !loaded.has(image))" @click="act({ action: 'accept', id: item.id })">{{ t.approve }}</MkButton>
						<MkButton @click="act({ action: 'reject', id: item.id })">{{ i18n.ts.reject }}</MkButton>
					</div>
				</article>
				<MkButton v-if="more" :disabled="busy" @click="open(section, items.at(-1)?.id)">{{ t.more }}</MkButton>
			</template>
		</template>
		<section v-if="form" class="_panel _gaps_m" :class="$style.card">
			<div :class="$style.row">
				<img v-if="form.avatar" :src="form.avatar" alt="" :class="$style.photo"/>
				<span v-else :class="$style.icon">{{ form.icon }}</span>
				<div><strong>{{ form.name }}</strong> · {{ t.note }}<div>{{ t.owner }} @{{ account?.username }}</div></div>
			</div>
			<MkButton v-if="editing && (data.review?.name || data.review?.avatar)" @click="applyProposal">{{ t.proposed }}</MkButton>
			<MkInput v-model="form.name" :maxlength="32"><template #label>{{ i18n.ts.name }}</template></MkInput>
			<div :class="$style.row">
				<label :class="$style.filePicker">{{ t.photo }}<input type="file" accept="image/png,image/jpeg,image/webp" @change="chooseAvatar"/></label>
				<MkButton v-if="form.avatar" @click="form.avatar = undefined">{{ t.useEmoji }}</MkButton>
			</div>
			<div :class="$style.row" role="group" :aria-label="t.icon">
				<button v-for="icon in data.icons" :key="icon" class="_button" :class="$style.choice" :aria-pressed="!form.avatar && form.icon === icon" @click="useIcon(icon)">{{ icon }}</button>
			</div>
			<strong>{{ t.permissions }}</strong>
			<MkInfo v-if="!grant">{{ t.scopeChange }}</MkInfo>
			<MkSwitch v-if="allowed('agent:profile')" v-model="profile">{{ t.profile }}<template #caption>{{ t.profileHint }}</template></MkSwitch>
			<MkSwitch v-if="allowed('agent:timeline:read')" v-model="readHome">{{ t.readHome }}<template #caption>{{ t.readHomeHint }}</template></MkSwitch>
			<MkSwitch v-if="allowed('agent:owner-note')" v-model="privateNote">{{ t.privateNote }}<template #caption>{{ t.directHint }}</template></MkSwitch>
			<MkSwitch v-if="privateNote" v-model="form.notify">{{ t.notify }}<template #caption>{{ t.noPreview }}</template></MkSwitch>
			<MkSwitch v-if="allowed('agent:bot-post')" v-model="botPost">{{ t.botPost }}<template #caption>{{ t.botPostHint }}</template></MkSwitch>
			<MkSwitch v-if="botPost && allowed('agent:bot-public')" v-model="botPublic">{{ t.botPublic }}<template #caption>{{ t.publicHint }}</template></MkSwitch>
			<MkSwitch v-if="allowed('agent:react')" v-model="react">{{ t.botReact }}<template #caption>{{ t.botReactHint }}</template></MkSwitch>
			<strong v-if="allowed('agent:publish')">{{ t.asOwner }} · @{{ account?.username }}</strong>
			<MkSwitch v-if="allowed('agent:publish')" v-model="publish">{{ t.publish }}<template #caption>{{ t.followers }}</template></MkSwitch>
			<MkSwitch v-if="publish && allowed('agent:public')" v-model="publicPost">{{ t.publicPost }}<template #caption>{{ t.publicHint }}</template></MkSwitch>
			<MkSwitch v-if="(publish || botPost) && allowed('agent:images')" v-model="images">{{ t.images }}<template #caption>{{ t.imagesHint }}</template></MkSwitch>
			<MkSwitch v-if="allowed('agent:mentions:read') && allowed('agent:mentions:handle')" v-model="receive">{{ t.receive }}<template #caption>{{ t.botMentionHint }}</template></MkSwitch>
			<MkSwitch v-if="receive && allowed('agent:mentions:reply')" v-model="reply">{{ t.reply }}<template #caption>{{ t.botReply }} {{ t.replyHint }}</template></MkSwitch>
			<MkSwitch v-if="receive && (data.review?.client.isolated || current?.settings?.thirdParty)" v-model="form.thirdParty">{{ t.thirdParty }}</MkSwitch>
			<MkSwitch v-if="publish || botPost || (receive && reply)" v-model="form.review" :disabled="!grant && current?.settings?.review">{{ t.review }}</MkSwitch>
			<div :class="$style.row">
				<MkButton primary :disabled="busy || !scopes.length || !form.name.trim()" @click="save">{{ grant ? t.allow : i18n.ts.save }}</MkButton>
				<MkButton :disabled="busy" @click="cancel">{{ grant ? i18n.ts.reject : i18n.ts.cancel }}</MkButton>
			</div>
		</section>
	</template>
</div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, watch, nextTick } from 'vue';
import type { Endpoints } from 'misskey-js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { host } from '@@/js/config.js';
import { getAccounts } from '@/accounts.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { canRevealFile, shouldHideFileByDefault } from '@/utility/sensitive-file.js';
import * as os from '@/os.js';
import { definePage } from '@/page.js';
import MkButton from '@/components/MkButton.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkInput from '@/components/MkInput.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkFeatureBanner from '@/components/MkFeatureBanner.vue';
import FormSection from '@/components/form/section.vue';

type Request = Endpoints['i/agents']['req'];
type Settings = NonNullable<Request['settings']>;
type Result = Endpoints['i/agents']['res'];
type Section = 'list' | 'inbox' | 'pending';
const t = i18n.ts._agentConnector;
const tabs = computed(() => ([{ id: 'list', name: t.title }, { id: 'inbox', name: t.inbox }, { id: 'pending', name: t.pending }] as const).filter(tab => tab.id !== 'inbox' || data.value?.legacyInbox || section.value === 'inbox'));
const query = new URLSearchParams(window.location.search);
const grant = query.get('grant') ?? undefined;
const endpoint = window.location.origin + '/agent/mcp';
const accounts = ref<{ id: string; username: string; token: string }[]>([]);
const selected = ref($i?.id);
const account = computed(() => accounts.value.find(u => u.id === selected.value));
const busy = ref(false);
const failed = ref(false);
const data = ref<Result>();
const editing = ref('');
const current = computed(() => data.value?.agents?.find(a => a.id === editing.value));
const section = ref<Section>('list');
const form = ref<Omit<Settings, 'scopes'>>();
const profile = ref(false);
const readHome = ref(false);
const privateNote = ref(false);
const botPost = ref(false);
const botPublic = ref(false);
const react = ref(false);
const publish = ref(false);
const images = ref(false);
const publicPost = ref(false);
const receive = ref(false);
const reply = ref(false);
const items = ref<NonNullable<Result['items']>>([]);
type Preview = NonNullable<NonNullable<Result['items']>[number]['images']>[number];
const revealed = ref(new WeakSet<Preview>());
const loaded = ref(new WeakSet<Preview>());
const failedImages = ref(new WeakSet<Preview>());
const more = ref(false);
const scopes = computed(() => {
	const list: Settings['scopes'] = [];
	if (profile.value) list.push('agent:profile');
	if (readHome.value) list.push('agent:timeline:read');
	if (privateNote.value) list.push('agent:owner-note');
	if (botPost.value) list.push('agent:bot-post');
	if (botPost.value && botPublic.value) list.push('agent:bot-public');
	if (react.value) list.push('agent:react');
	if ((publish.value || botPost.value) && images.value) list.push('agent:images');
	if (publish.value) list.push('agent:publish');
	if (publish.value && publicPost.value) list.push('agent:public');
	if (receive.value) {
		list.push('agent:mentions:read', 'agent:mentions:handle');
		if (reply.value) list.push('agent:mentions:reply');
	}
	return list;
});

const setupId = ref('');
const setupPanels = ref<HTMLElement[]>([]);
const username = ref('');
const choices = ref<string[]>([]);
const wrongBot = ref(false);
const availability = ref<'idle' | 'checking' | 'ok' | 'taken' | 'error'>('idle');

function discuss(id: string) {
	return copyPrompt(i18n.tsx._agentConnector.discussPrompt({ id }), t.discuss);
}

function setup(id: string, ids: string[] = []) {
	setupId.value = id;
	choices.value = ids;
	username.value = ids[0] ?? '';
	if (id) void nextTick(() => setupPanels.value[0]?.scrollIntoView({ block: 'nearest' }));
}

watch([setupId, username], ([id, value], _, onCleanup) => {
	availability.value = 'idle';
	if (!id || !value) return;
	if (!/^[a-zA-Z0-9_]{1,20}$/.test(value)) {
		availability.value = 'taken';
		return;
	}
	availability.value = 'checking';
	let stale = false;
	const timer = window.setTimeout(async () => {
		try {
			const result = await request({ action: 'checkBot', id, username: value });
			if (!stale) availability.value = result.available ? 'ok' : 'taken';
		} catch {
			if (!stale) availability.value = 'error';
		}
	}, 350);
	onCleanup(() => {
		stale = true;
		window.clearTimeout(timer);
	});
}, { flush: 'sync' });

async function createBot(id: string) {
	const name = username.value;
	if (id !== setupId.value || availability.value !== 'ok' || !account.value) return;
	await act({ action: 'createBot', id, username: name }, i18n.tsx._agentConnector.botCreateQuestion({ username: name, owner: account.value.username }));
	if (data.value?.agents?.some(a => a.id === id && a.botUsername)) setup('');
}

function allowed(scope: string) {
	return (data.value?.review?.scopes ?? current.value?.settings?.scopes ?? []).includes(scope);
}

function status(state?: string) {
	if (state === 'active') return t.connected;
	if (state === 'paused') return t.pause;
	return state === 'expired' ? t.expired : t.revoked;
}

function capabilities(s: string[] = []) {
	return [s.includes('agent:bot-post') && t.botPost, s.includes('agent:bot-public') && t.botPublic, s.includes('agent:react') && t.botReact,
		s.includes('agent:images') && t.images, s.includes('agent:profile') && t.profile, s.includes('agent:owner-note') && t.privateNote, s.includes('agent:publish') && t.asOwner, s.includes('agent:public') && i18n.ts._visibility.public,
		s.includes('agent:timeline:read') && t.readHome, s.includes('agent:mentions:read') && t.receive, s.includes('agent:mentions:reply') && t.reply].filter(Boolean).join(' · ');
}

function copy() {
	return copyPrompt(i18n.tsx._agentConnector.prompt({ url: endpoint }), t.add);
}

function copyGuide(id: string) {
	return copyPrompt(i18n.tsx._agentConnector.guidePrompt({ id }), t.guide);
}

async function copyPrompt(text: string, title: string) {
	try {
		await navigator.clipboard.writeText(text);
		os.toast(t.guideCopied);
	} catch {
		os.alert({ type: 'info', title, text });
	}
}

function edit(id: string) {
	editing.value = id;
	const s = current.value?.settings;
	form.value = {
		icon: s?.icon ?? '🪐', name: s?.name ?? data.value?.review?.name ?? data.value?.review?.client.name ?? '',
		avatar: s ? s.avatar : data.value?.review?.avatar,
		review: s?.review ?? true, notify: s?.notify ?? true, thirdParty: s?.thirdParty ?? false,
	};
	profile.value = !!s?.scopes.includes('agent:profile') && allowed('agent:profile');
	readHome.value = !!s?.scopes.includes('agent:timeline:read') && allowed('agent:timeline:read');
	privateNote.value = allowed('agent:owner-note') && (!s || s.scopes.includes('agent:owner-note'));
	botPost.value = !!s?.scopes.includes('agent:bot-post') && allowed('agent:bot-post');
	botPublic.value = !!s?.scopes.includes('agent:bot-public') && allowed('agent:bot-public');
	react.value = !!s?.scopes.includes('agent:react') && allowed('agent:react');
	images.value = !!s?.scopes.includes('agent:images') && allowed('agent:images');
	publish.value = !!s?.scopes.includes('agent:publish') && allowed('agent:publish');
	publicPost.value = !!s?.scopes.includes('agent:public') && allowed('agent:public');
	receive.value = !!s?.scopes.includes('agent:mentions:read') && allowed('agent:mentions:read') && allowed('agent:mentions:handle');
	reply.value = !!s?.scopes.includes('agent:mentions:reply') && allowed('agent:mentions:reply');
}

async function reveal(image: Preview) {
	if (await canRevealFile({ isSensitive: image.sensitive })) revealed.value.add(image);
}

function useIcon(icon: string) {
	if (!form.value) return;
	form.value.icon = icon;
	form.value.avatar = undefined;
}

function applyProposal() {
	if (!form.value || !data.value?.review) return;
	const { name, avatar } = data.value.review;
	if (name) form.value.name = name;
	if (avatar) form.value.avatar = avatar;
}

async function chooseAvatar(event: Event) {
	const input = event.currentTarget as HTMLInputElement;
	const file = input.files?.[0];
	const target = form.value;
	input.value = '';
	if (!file || !target || busy.value) return;
	busy.value = true;
	try {
		if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8388608) throw new Error();
		const bitmap = await createImageBitmap(file);
		const canvas = window.document.createElement('canvas');
		canvas.width = canvas.height = 96;
		const side = Math.min(bitmap.width, bitmap.height);
		const context = canvas.getContext('2d');
		if (!context) throw new Error();
		context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 96, 96);
		bitmap.close();
		const avatar = canvas.toDataURL('image/webp', 0.8);
		if (avatar.length > 16384) throw new Error();
		if (target === form.value) target.avatar = avatar;
	} catch {
		os.alert({ type: 'error', text: t.imageError });
	} finally {
		busy.value = false;
	}
}

function request(params: Request) {
	return misskeyApi('i/agents', params, account.value?.token);
}

async function open(next: Section, before?: string, id?: string) {
	const result = await request({ action: next, before, id, key: grant });
	if (next === 'list') data.value = result;
	else {
		if (next === 'inbox' && id && result.items?.[0]?.noteId) {
			window.location.replace('/notes/' + result.items[0].noteId);
			return;
		}
		items.value = [...(before ? items.value : []), ...result.items ?? []];
		more.value = result.items?.length === (next === 'pending' ? 4 : 30);
	}
	section.value = next;
}

async function changeAccount() {
	editing.value = '';
	form.value = undefined;
	items.value = [];
	busy.value = true;
	try {
		await open('list');
		if (grant && data.value?.review) edit('');
	} catch {
		failed.value = true;
	} finally {
		busy.value = false;
	}
}

async function act(params: Request, confirm?: string) {
	if (busy.value || (confirm && (await os.confirm({ type: 'warning', text: confirm })).canceled)) return;
	busy.value = true;
	try {
		const result = await request(params);
		if (params.action === 'openDirect' && result.noteId) {
			window.location.assign('/notes/' + result.noteId);
			return;
		}
		if (result.redirect) {
			window.location.assign(result.redirect);
			return;
		}
		form.value = undefined;
		await open(section.value);
	} catch {
		os.alert({ type: 'error', text: t.unavailable });
	} finally {
		busy.value = false;
	}
}

function save() {
	if (!form.value || !scopes.value.length) return;
	void act({ action: grant ? 'allow' : 'update', id: editing.value || undefined, key: grant,
		settings: { ...form.value, name: form.value.name.trim(), scopes: scopes.value, thirdParty: receive.value && form.value.thirdParty } });
}

function cancel() {
	if (grant) void act({ action: 'deny', key: grant });
	else form.value = undefined;
}

onMounted(async () => {
	if (!$i || window.top !== window.self) {
		failed.value = true;
		return;
	}
	accounts.value = [$i];
	if (grant) {
		const available = await getAccounts().catch(() => []);
		for (const a of available) {
			if (a.host === host && a.id !== $i.id && a.token) accounts.value.push({ id: a.id, username: a.username, token: a.token });
		}
	}
	await changeAccount();
	const bot = query.get('bot');
	if (!grant && bot && !failed.value) {
		const mine = data.value?.agents?.find(a => a.id === bot);
		if (!mine || mine.state !== 'active') wrongBot.value = true;
		else if (!mine.botUsername) setup(bot, [...new Set((query.get('ids') ?? '').split(',').filter(v => /^[a-zA-Z0-9_]{1,20}$/.test(v)))].slice(0, 3));
	}
	if (!grant && query.has('item') && !failed.value) await open('inbox', undefined, query.get('item')!);
});

definePage(() => ({ title: t.title, icon: 'ti ti-robot' }));
</script>

<style module lang="scss">
.root {
	max-width: 680px;
	margin: auto;
	overflow-wrap: anywhere;
}
.setup {
	border-block: 1px solid var(--MI_THEME-divider);
	padding-block: 16px;
	line-height: 1.6;
	scroll-margin-block: 72px;
}
.available {
	color: var(--MI_THEME-success);
}
.card {
	padding: var(--MI-margin, 16px);
}
.row {
	display: flex;
	flex-wrap: wrap;
	gap: 10px;
	align-items: center;
}
.select {
	display: block;
	box-sizing: border-box;
	width: 100%;
	margin-top: 6px;
	padding: 10px;
	border: 1px solid var(--MI_THEME-divider);
	border-radius: 8px;
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fg);
}
.photo {
	width: 46px;
	height: 46px;
	border-radius: 50%;
	object-fit: cover;
}
.filePicker {
	display: grid;
	gap: 6px;
	min-width: 0;

	> input {
		max-width: 100%;
	}
}
.icon {
	font-size: 2em;
}
.choice {
	border: 2px solid transparent;
	border-radius: 100%;
	font-size: 1.65em;
	padding: 6px;

	&[aria-pressed=true] {
		border-color: var(--MI_THEME-accent);
		background: var(--MI_THEME-accentedBg);
	}
}
.attachment {
	margin: 0;
	overflow-wrap: anywhere;

	img {
		display: block;
		max-width: 100%;
		max-height: 50vh;
		object-fit: contain;
		border-radius: 8px;
	}
}
.body {
	white-space: pre-wrap;
	line-height: 1.7;
}
</style>
