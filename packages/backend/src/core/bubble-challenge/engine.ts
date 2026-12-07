/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DropAndFusionGame } from 'misskey-bubble-game';
import type { ChallengeSettings } from './contracts.js';

export type ChallengeInput = { frame: number; sequence: number; operation: 'drop' | 'hold'; x: number };

export class ChallengeEngine {
	public readonly game: DropAndFusionGame;
	public score = 0;
	public maxCombo = 0;
	public combo = 0;
	public annihilations = 0;
	public fragments = 0;
	public fragmentProgress = 0;
	public ended = false;
	public next: number[] = [];
	public hold: number | null = null;
	public sequence = 0;
	public readonly inputs: ChallengeInput[] = [];

	constructor(seed: string, public readonly stake: number, public readonly policy: ChallengeSettings) {
		this.game = new DropAndFusionGame({ seed, gameMode: 'normal', getMonoRenderOptions: () => ({}) });
		this.game.on('changeScore', value => { this.score = value; });
		this.game.on('changeCombo', value => { this.combo = value; this.maxCombo = Math.max(this.maxCombo, value); });
		this.game.on('changeStock', value => { this.next = value.map(x => x.mono.level); });
		this.game.on('changeHolding', value => { this.hold = value?.mono.level ?? null; });
		this.game.on('gameOver', () => { this.ended = true; });
		this.game.on('fusioned', (_x, _y, next) => {
			if (next === null) this.annihilations++;
			// Medium-or-larger merges award a small, deterministic bonus, including before the first annihilation.
			if (next !== null && next.level < 4) return;
			this.fragmentProgress++;
			if (this.fragmentProgress % this.policy.fragmentEvery === 0) {
				this.fragments = Math.min(this.fragmentCap, this.fragments + (this.combo >= 5 ? 2 : 1));
			}
		});
		this.game.start();
	}

	public get fragmentCap() { return Math.floor(this.stake * this.policy.fragmentPercent / 100); }
	public get earned() { return Math.min(this.annihilations, this.policy.rewardMultiplier) * this.stake + this.fragments; }
	public get rewardLimit() { return this.stake * this.policy.rewardMultiplier + this.fragmentCap; }
	public tick() { if (!this.ended) this.game.tick(); }

	public input(sequence: number, operation: 'drop' | 'hold', x = 225) {
		if (sequence <= this.sequence) return;
		if (sequence !== this.sequence + 1) throw new Error('操作を同期しています。再接続してください。');
		if (this.ended) return;
		this.inputs.push({ frame: this.game.frame, sequence, operation, x });
		this.sequence = sequence;
		if (operation === 'drop') this.game.drop(x);
		else this.game.hold();
	}

	public restore(inputs: ChallengeInput[], frame: number) {
		let index = 0;
		for (let current = 0; current <= frame; current++) {
			while (index < inputs.length && inputs[index].frame === current) {
				const input = inputs[index++];
				this.input(input.sequence, input.operation, input.x);
			}
			if (current < frame) this.tick();
		}
	}

	public snapshot() {
		return {
			annihilations: this.annihilations, fragments: this.fragments, fragmentCap: this.fragmentCap,
			earned: this.earned, score: this.score, maxCombo: this.maxCombo, frame: this.game.frame,
			sequence: this.sequence, next: this.next, hold: this.hold,
			bodies: this.game.engine.world.bodies.flatMap(body => {
				const mono = this.game.monoDefinitions.find(x => x.id === body.label);
				return mono ? [{ id: body.id, level: mono.level, x: body.position.x, y: body.position.y, angle: body.angle }] : [];
			}),
		};
	}

	public dispose() { this.game.dispose(); }
}
