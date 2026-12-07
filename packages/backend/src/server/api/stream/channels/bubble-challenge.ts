/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { bindThis } from '@/decorators.js';
import { bubbleWorkerCommand } from '@/core/bubble-challenge/proxy.js';
import { isJsonObject } from '@/misc/json-value.js';
import type { JsonValue } from '@/misc/json-value.js';
import Channel, { type ChannelRequest } from '../channel.js';

@Injectable({ scope: Scope.TRANSIENT })
export class BubbleChallengeChannel extends Channel {
	public readonly chName = 'bubbleChallenge';
	public static shouldShare = true;
	public static requireCredential = true as const;
	public static kind = 'write:account';
	private active = false;
	private lastHeartbeat = -Infinity;
	private lastSync = -Infinity;
	private syncing = false;

	constructor(@Inject(REQUEST) request: ChannelRequest) { super(request); }

	@bindThis
	public init(): boolean {
		if (!this.user) return false;
		// The topic is always derived from the authenticated user, never client parameters.
		this.subscriber.on(`bubbleChallengeStream:${this.user.id}`, this.send);
		this.active = true;
		return true;
	}

	@bindThis
	public onMessage(type: string, body: JsonValue): void {
		if (!this.active || !this.user || !isJsonObject(body)) return;
		if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)) return;
		if (type === 'sync') {
			if (this.syncing || Date.now() - this.lastSync < 250 || !Array.isArray(body.inputs) || body.inputs.length > 256 || !Number.isSafeInteger(body.frame)) return;
			this.syncing = true;
			this.lastSync = Date.now();
			void bubbleWorkerCommand({ action: 'sync', userId: this.user.id, id: body.id, frame: body.frame, inputs: body.inputs }).then(result => {
				if (this.active && result.session) this.send('state', result.session);
			}).catch(() => { if (this.active) this.send('unavailable', null); }).finally(() => { this.syncing = false; });
			return;
		}
		if (type !== 'heartbeat' || Date.now() - this.lastHeartbeat < 10000) return;
		this.lastHeartbeat = Date.now();
		void bubbleWorkerCommand({ action: 'heartbeat', userId: this.user.id, id: body.id }).then(result => {
			if (this.active && result.session) this.send('state', result.session);
		}).catch(() => { if (this.active) this.send('unavailable', null); });
	}

	@bindThis
	public dispose(): void {
		this.active = false;
		if (this.user) this.subscriber.off(`bubbleChallengeStream:${this.user.id}`, this.send);
	}
}
