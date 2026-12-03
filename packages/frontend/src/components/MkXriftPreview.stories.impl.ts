/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import type { SummalyResult } from '@misskey-dev/summaly';
import type { XriftPreview } from 'misskey-js';
import MkXriftPreview from './MkXriftPreview.vue';

const url = 'https://app.xrift.net/world/4b84ca2a-06cc-4351-a2df-adc904eec8e4';
const summary: SummalyResult & { xrift: XriftPreview } = {
	url, title: 'Cozy Workspace Cafe', description: '雨の街並みを眺める、中庭のある作業カフェ。静かなBGMで、自分のペースで過ごせます。', thumbnail: null, thumbnailStyle: 'summary_large_image', icon: null, sitename: 'XRift',
	player: { url: null, width: null, height: null, allow: [] }, activityPub: null, fediverseCreator: null,
	xrift: { type: 'world', state: 'available', creator: 'ワールド作者', totalVisits: 12345, visitsLast7Days: 234, publicInstances: 2 },
};
export const World = {
	render(args) {
		return { components: { MkXriftPreview }, setup: () => ({ args }), template: '<div style="width:640px;max-width:100%"><MkXriftPreview v-bind="args"/></div>' };
	},
	args: { url, type: 'world', summary, loading: false, failed: false },
	parameters: { layout: 'padded' },
} satisfies StoryObj<typeof MkXriftPreview>;
export const Mobile = { ...World, render(args) { return { components: { MkXriftPreview }, setup: () => ({ args }), template: '<div style="width:340px;max-width:100%"><MkXriftPreview v-bind="args"/></div>' }; } } satisfies StoryObj<typeof MkXriftPreview>;
export const Empty = { ...World, args: { ...World.args, summary: { ...summary, xrift: { ...summary.xrift, publicInstances: 0 } } } } satisfies StoryObj<typeof MkXriftPreview>;
export const Room = { ...World, args: { ...World.args, type: 'instance', url: url.replace('/world/', '/instance/'), summary: { ...summary, xrift: { ...summary.xrift, type: 'instance', worldUrl: url, currentUsers: 2, maxCapacity: 20, participantAvatars: [null, null], createdAt: new Date(Date.now() - 84 * 60_000).toISOString() } } } } satisfies StoryObj<typeof MkXriftPreview>;
export const RoomCompact = { ...Room, render(args) { return { components: { MkXriftPreview }, setup: () => ({ args }), template: '<div style="width:340px;max-width:100%"><MkXriftPreview v-bind="args"/></div>' }; } } satisfies StoryObj<typeof MkXriftPreview>;
export const UnavailableRoom = { ...Room, args: { ...Room.args, summary: { ...Room.args.summary, xrift: { type: 'instance', state: 'unavailable', creator: null } } } } satisfies StoryObj<typeof MkXriftPreview>;
export const UnavailableRoomCompact = { ...UnavailableRoom, render: RoomCompact.render } satisfies StoryObj<typeof MkXriftPreview>;
export const Profile = { ...World, args: { ...World.args, type: 'user', summary: { ...summary, title: 'ワールド作者', xrift: { type: 'user', state: 'available', creator: null, totalWorlds: 12, createdAt: '2026-01-01T00:00:00Z', worlds: Array.from({ length: 8 }, (_, i) => ({ url: i ? `${url}?world=${i}` : url, title: i ? `World ${i + 1}` : summary.title!, thumbnail: null })) } } } } satisfies StoryObj<typeof MkXriftPreview>;
export const Unavailable = { ...World, args: { ...World.args, summary: { ...summary, xrift: { type: 'world', state: 'unavailable', creator: null } } } } satisfies StoryObj<typeof MkXriftPreview>;
export const Loading = { ...World, args: { ...World.args, summary: null, loading: true } } satisfies StoryObj<typeof MkXriftPreview>;
export const Error = { ...World, args: { ...World.args, summary: null, failed: true } } satisfies StoryObj<typeof MkXriftPreview>;
export const Item = { ...World, args: { ...World.args, type: 'item', url: url.replace('/world/', '/marketplace/'), summary: { ...summary, title: 'Picture Frame', description: '写真を飾れる額縁。ワールドに置いて、お気に入りの写真を展示できます。', xrift: { type: 'item', state: 'available', creator: 'Item creator', acquireCount: 42 } } } } satisfies StoryObj<typeof MkXriftPreview>;

export const ProfileWithoutWorlds = { ...Profile, args: { ...Profile.args, summary: { ...Profile.args.summary, xrift: { ...Profile.args.summary.xrift, totalWorlds: 0, worlds: [] } } } } satisfies StoryObj<typeof MkXriftPreview>;

export const EventPreview = {
	...World,
	args: {
		...World.args, type: 'event', url: url.replace('/world/', '/events/'),
		summary: { ...summary, title: 'XRift Music Night', description: '音楽を楽しむイベントです。', xrift: { type: 'event', state: 'available', creator: 'イベント主催者', eventStatus: 'live', currentUsers: 27, startAt: '2026-12-01T13:30:00.000Z', endAt: '2026-12-01T15:00:00.000Z' } },
	},
} satisfies StoryObj<typeof MkXriftPreview>;
export const EventUpcoming = { ...EventPreview, args: { ...EventPreview.args, summary: { ...EventPreview.args.summary, xrift: { ...EventPreview.args.summary.xrift, eventStatus: 'upcoming', currentUsers: undefined } } } } satisfies StoryObj<typeof MkXriftPreview>;
export const EventCompact = { ...EventPreview, render: Mobile.render } satisfies StoryObj<typeof MkXriftPreview>;
export const EventRoom = {
	...Room,
	args: { ...Room.args, summary: { ...Room.args.summary, title: 'Music Night 会場', thumbnail: 'https://assets.xrift.net/event-thumbnail.png', xrift: { ...Room.args.summary.xrift, eventUrl: EventPreview.args.url } } },
} satisfies StoryObj<typeof MkXriftPreview>;
export const EventRoomCompact = { ...EventRoom, render: Mobile.render } satisfies StoryObj<typeof MkXriftPreview>;
