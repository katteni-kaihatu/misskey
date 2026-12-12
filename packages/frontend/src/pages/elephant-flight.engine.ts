/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { FlightSimulation, FLIGHT_WIDTH, FLIGHT_HEIGHT } from 'misskey-bubble-game/flight.js';
import type { ElephantFlightCallbacks } from 'misskey-bubble-game/flight.js';
export { FLIGHT_WIDTH, FLIGHT_HEIGHT, flightDifficulties } from 'misskey-bubble-game/flight.js';
export type { ElephantFlightCallbacks, ElephantFlightState, ElephantFlightDifficulty } from 'misskey-bubble-game/flight.js';

type Cloud = { x: number; y: number; size: number; speed: number };
const STEP = 1000 / 60;
const GROUND = 56;
const FLOOR = FLIGHT_HEIGHT - GROUND;
const PLAYER_X = 92;
const PLAYER_RADIUS = 15;
const GATE_WIDTH = 58;
const TOWER_COLORS = [['#9b6a3c', '#6f4726'], ['#8a5a44', '#5e3526'], ['#6f5a7a', '#463552'], ['#4f5f7f', '#2e3a55']];

/** Canvas rendering around the shared deterministic flight simulation. */
export class ElephantFlightGame extends FlightSimulation {
	private clouds: Cloud[] = [];
	private visualTick = 0;
	private crashedAt = 0;
	private last = 0;
	private rest = 0;
	private handle: number | null = null;
	private readonly ctx: CanvasRenderingContext2D;
	private readonly sprite = new Image();

	constructor(private readonly canvas: HTMLCanvasElement, callbacks: ElephantFlightCallbacks = {}, spriteUrl = '/client-assets/drop-and-fusion/elephant-bonus.png', seed: string = crypto.randomUUID()) {
		super(seed, callbacks);
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas is unavailable');
		this.ctx = ctx;
		this.sprite.src = spriteUrl;
		const ratio = Math.min(window.devicePixelRatio || 1, 3);
		canvas.width = FLIGHT_WIDTH * ratio;
		canvas.height = FLIGHT_HEIGHT * ratio;
		ctx.scale(ratio, ratio);
		for (let i = 0; i < 5; i++) this.clouds.push({ x: Math.random() * FLIGHT_WIDTH, y: 30 + Math.random() * 260, size: 16 + Math.random() * 20, speed: 0.2 + Math.random() * 0.4 });
		this.reset();
		this.handle = window.requestAnimationFrame(this.animate);
	}

	/** 終了時の位置を、衝突時の白いフラッシュを含めずに保存する。 */
	public capture(): string | null {
		try {
			this.render(false);
			const image = window.document.createElement('canvas');
			image.width = FLIGHT_WIDTH;
			image.height = FLIGHT_HEIGHT;
			const context = image.getContext('2d');
			if (!context) return null;
			context.drawImage(this.canvas, 0, 0, FLIGHT_WIDTH, FLIGHT_HEIGHT);
			return image.toDataURL('image/png');
		} catch {
			return null;
		}
	}

	public dispose(): void {
		if (this.handle != null) window.cancelAnimationFrame(this.handle);
		this.handle = null;
	}

	protected override crash(notify = true): void { this.crashedAt = this.visualTick; super.crash(notify); }

	private animate = (now: number): void => {
		this.handle = window.requestAnimationFrame(this.animate);
		// タブを離れていた間のぶんを一気に進めない。
		this.rest += Math.min(now - (this.last || now), STEP * 5);
		this.last = now;
		while (this.rest >= STEP) {
			this.rest -= STEP;
			if (!this.paused) {
				this.visualTick++;
				for (const cloud of this.clouds) {
					if (this.state !== 'crashed') cloud.x -= cloud.speed;
					if (cloud.x < -cloud.size * 3) { cloud.x = FLIGHT_WIDTH + cloud.size * 2; cloud.y = 30 + Math.random() * 260; }
				}
				this.step();
			}
		}
		this.render();
	};

	private render(impactFlash = true): void {
		const ctx = this.ctx;
		const sky = ctx.createLinearGradient(0, 0, 0, FLOOR);
		sky.addColorStop(0, '#8fd0f5');
		sky.addColorStop(1, '#fde9c4');
		ctx.fillStyle = sky;
		ctx.fillRect(0, 0, FLIGHT_WIDTH, FLOOR);

		ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
		for (const cloud of this.clouds) {
			ctx.beginPath();
			ctx.arc(cloud.x, cloud.y, cloud.size, 0, Math.PI * 2);
			ctx.arc(cloud.x + cloud.size, cloud.y + cloud.size * 0.2, cloud.size * 0.8, 0, Math.PI * 2);
			ctx.arc(cloud.x - cloud.size, cloud.y + cloud.size * 0.25, cloud.size * 0.7, 0, Math.PI * 2);
			ctx.fill();
		}

		for (const gate of this.gates) {
			const colors = TOWER_COLORS[Math.min(gate.stage, TOWER_COLORS.length - 1)];
			this.renderTower(gate.x, 0, gate.gapY - gate.gap / 2, true, colors);
			this.renderTower(gate.x, gate.gapY + gate.gap / 2, FLOOR, false, colors);
		}

		ctx.fillStyle = '#d9a441';
		ctx.fillRect(0, FLOOR, FLIGHT_WIDTH, GROUND);
		ctx.fillStyle = '#7fb24a';
		ctx.fillRect(0, FLOOR, FLIGHT_WIDTH, 10);
		ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
		for (let x = -(this.distance % 36); x < FLIGHT_WIDTH; x += 36) ctx.fillRect(x, FLOOR + 22, 18, 5);

		ctx.save();
		ctx.translate(PLAYER_X, this.y + (this.state === 'ready' ? Math.sin(this.visualTick / 14) * 7 : 0));
		ctx.rotate(this.state === 'ready' ? 0 : Math.max(-0.45, Math.min(1.2, this.vy / 9)));
		// 元の絵は左向きなので、進行方向へ反転する。
		ctx.scale(-1, 1);
		if (this.sprite.complete && this.sprite.naturalWidth > 0) {
			ctx.drawImage(this.sprite, -21, -21, 42, 42);
		} else {
			ctx.fillStyle = '#8a8f98';
			ctx.beginPath();
			ctx.arc(0, 0, PLAYER_RADIUS, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.restore();

		ctx.font = 'bold 44px sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'top';
		ctx.lineWidth = 6;
		ctx.strokeStyle = 'rgba(60, 40, 20, 0.85)';
		ctx.fillStyle = '#fff';
		ctx.strokeText(String(this.score), FLIGHT_WIDTH / 2, 24);
		ctx.fillText(String(this.score), FLIGHT_WIDTH / 2, 24);

		if (impactFlash && this.state === 'crashed' && this.visualTick - this.crashedAt < 8) {
			ctx.fillStyle = `rgba(255, 255, 255, ${0.6 - (this.visualTick - this.crashedAt) * 0.07})`;
			ctx.fillRect(0, 0, FLIGHT_WIDTH, FLIGHT_HEIGHT);
		}
	}

	/** 丸太を積んだやぐら。 */
	private renderTower(x: number, from: number, to: number, hanging: boolean, colors: string[]): void {
		const ctx = this.ctx;
		ctx.fillStyle = colors[0];
		ctx.fillRect(x + 4, from, GATE_WIDTH - 8, to - from);
		ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
		for (let y = hanging ? to - 34 : from + 34; hanging ? y > from : y < to; y += hanging ? -26 : 26) ctx.fillRect(x + 4, y, GATE_WIDTH - 8, 4);
		ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
		ctx.fillRect(x + 9, from, 6, to - from);
		ctx.fillStyle = colors[1];
		ctx.beginPath();
		ctx.roundRect(x, hanging ? to - 18 : from, GATE_WIDTH, 18, 6);
		ctx.fill();
	}
}
