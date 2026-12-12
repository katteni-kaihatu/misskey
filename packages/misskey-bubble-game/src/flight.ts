/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import seedrandom from 'seedrandom';
import sin from '@stdlib/math-base-special-sin';

export type ElephantFlightState = 'ready' | 'flying' | 'crashed';
export type ElephantFlightCallbacks = { onStart?: () => void; onPass?: (score: number) => void; onCrash?: (score: number) => void };
type Gate = { x: number; gapY: number; baseY: number; phase: number; gap: number; sway: number; swaySpeed: number; stage: number; passed: boolean };
type GateShape = { gap: number; sway: number; swaySpeed: number; jitter: number };
export type ElephantFlightDifficulty = GateShape & { speed: number; spacing: number; ramp: number; stages: ({ from: number } & Partial<GateShape>)[] };
export const FLIGHT_WIDTH = 360;
export const FLIGHT_HEIGHT = 540;
export const FLIGHT_MAX_FRAMES = 108000;
export const FLIGHT_MAX_FLAPS = 6000;
export const flightDifficulties: ElephantFlightDifficulty[] = [
	{ gap: 128, sway: 0, swaySpeed: 1, jitter: 0, speed: 2.7, spacing: 200, ramp: 0.006, stages: [{ from: 30, sway: 14 }] },
	{ gap: 116, sway: 14, swaySpeed: 1, jitter: 0, speed: 3.1, spacing: 195, ramp: 0.008, stages: [{ from: 20, sway: 26 }, { from: 40, swaySpeed: 1.7 }] },
	{ gap: 106, sway: 26, swaySpeed: 1, jitter: 0, speed: 3.5, spacing: 190, ramp: 0.01, stages: [{ from: 15, swaySpeed: 1.7 }, { from: 30, gap: 96 }, { from: 45, jitter: 30 }] },
];
const FLOOR = FLIGHT_HEIGHT - 56;
const PLAYER_X = 92;
const PLAYER_RADIUS = 15;
const GATE_WIDTH = 58;

/** Shared, fixed-step physics. Only seeded gate randomness affects collision and rewards. */
export class FlightSimulation {
	public state: ElephantFlightState = 'ready';
	public score = 0;
	public frame = 0;
	public flaps: number[] = [];
	protected y = FLOOR / 2;
	protected vy = 0;
	protected gates: Gate[] = [];
	protected distance = 0;
	protected level = 0;
	protected paused = false;
	protected difficulty = flightDifficulties[0];
	private created = 0;
	private lastBaseY = FLOOR / 2;
	private random: () => number;

	constructor(private readonly seed: string, protected readonly callbacks: ElephantFlightCallbacks = {}) {
		this.random = seedrandom(seed);
		this.reset();
	}

	public reset(level = this.level): void {
		this.level = level;
		this.difficulty = flightDifficulties[Math.max(0, Math.min(level, flightDifficulties.length - 1))];
		this.state = 'ready'; this.score = 0; this.frame = 0; this.flaps = [];
		this.y = FLOOR / 2; this.vy = 0; this.distance = 0; this.gates = [];
		this.created = 0; this.lastBaseY = FLOOR / 2; this.paused = false; this.random = seedrandom(this.seed);
		for (let i = 0; i < 3; i++) this.gates.push(this.createGate(FLIGHT_WIDTH + 120 + i * this.difficulty.spacing));
	}

	public flap(): void {
		if (this.state === 'crashed' || this.paused || this.flaps.at(-1) === this.frame || this.flaps.length >= FLIGHT_MAX_FLAPS) return;
		if (this.state === 'ready') { this.state = 'flying'; this.callbacks.onStart?.(); }
		this.flaps.push(this.frame); this.vy = -6.9;
	}

	public pause(): void { this.paused = true; }
	public resume(): void { this.paused = false; }
	public stop(): void { if (this.state !== 'crashed') this.crash(false); }
	protected crash(notify = true): void { this.state = 'crashed'; if (notify) this.callbacks.onCrash?.(this.score); }

	private createGate(x: number): Gate {
		const index = this.created++;
		const shape: GateShape = { gap: this.difficulty.gap, sway: this.difficulty.sway, swaySpeed: this.difficulty.swaySpeed, jitter: this.difficulty.jitter };
		let stage = 0;
		for (const { from, ...target } of this.difficulty.stages) {
			if (index < from) break;
			stage++;
			const rate = Math.min(1, (index - from + 1) / 5);
			for (const key of Object.keys(target) as (keyof GateShape)[]) shape[key] += (target[key]! - shape[key]) * rate;
		}
		const min = 60 + shape.gap / 2 + shape.sway;
		const max = FLOOR - 60 - shape.gap / 2 - shape.sway;
		const baseY = Math.max(this.lastBaseY - 150, Math.min(this.lastBaseY + 150, min + this.random() * (max - min)));
		this.lastBaseY = baseY;
		return { x: x + (this.random() * 2 - 1) * shape.jitter, gapY: baseY, baseY, phase: this.random() * Math.PI * 2, gap: shape.gap, sway: shape.sway, swaySpeed: shape.swaySpeed, stage, passed: false };
	}

	public step(): void {
		if (this.paused || this.state !== 'flying') return;
		if (this.frame >= FLIGHT_MAX_FRAMES) { this.crash(); return; }
		this.frame++;
		this.vy = Math.min(this.vy + 0.42, 10); this.y += this.vy;
		if (this.y < PLAYER_RADIUS) { this.y = PLAYER_RADIUS; this.vy = 0; }
		if (this.y > FLOOR - PLAYER_RADIUS) { this.y = FLOOR - PLAYER_RADIUS; this.crash(); return; }
		const speed = this.difficulty.speed * Math.min(1.35, 1 + this.score * this.difficulty.ramp);
		this.distance += speed;
		for (const gate of this.gates) {
			gate.x -= speed;
			gate.gapY = gate.baseY + sin(this.frame / 38 * gate.swaySpeed + gate.phase) * gate.sway;
			if (!gate.passed && gate.x + GATE_WIDTH < PLAYER_X - PLAYER_RADIUS) { gate.passed = true; this.score++; this.callbacks.onPass?.(this.score); }
			const nearestX = Math.max(gate.x, Math.min(PLAYER_X, gate.x + GATE_WIDTH));
			const top = gate.gapY - gate.gap / 2, bottom = gate.gapY + gate.gap / 2;
			const hits = (edgeY: number) => (PLAYER_X - nearestX) ** 2 + (this.y - edgeY) ** 2 < PLAYER_RADIUS ** 2;
			if (hits(Math.min(this.y, top)) || hits(Math.max(this.y, bottom))) { this.crash(); return; }
		}
		if (this.gates[0].x + GATE_WIDTH < -10) {
			this.gates.shift(); this.gates.push(this.createGate(this.gates[this.gates.length - 1].x + this.difficulty.spacing));
		}
	}
}

/** Validate bounded, append-only input logs before replaying them. Claimed scores are never authoritative. */
export function replayFlight(seed: string, level: number, frame: number, flaps: readonly number[], previous?: { frame: number; flaps: readonly number[] }): FlightSimulation {
	if (!Number.isSafeInteger(frame) || frame < 0 || frame > FLIGHT_MAX_FRAMES || flaps.length > FLIGHT_MAX_FLAPS ||
		flaps.some((value, index) => !Number.isSafeInteger(value) || value < 0 || value >= frame || (index > 0 && value <= flaps[index - 1])) ||
		(previous && (frame < previous.frame || previous.flaps.some((value, index) => flaps[index] !== value) || flaps.slice(previous.flaps.length).some(value => value < previous.frame)))) throw new Error('Invalid flight input log');
	const game = new FlightSimulation(seed); game.reset(level);
	let input = 0;
	while (game.frame < frame) {
		if (flaps[input] === game.frame) { game.flap(); input++; }
		if (game.state !== 'flying') throw new Error('Flight advanced without valid input or after crashing');
		game.step();
	}
	if (input !== flaps.length) throw new Error('Unused flight input');
	return game;
}
