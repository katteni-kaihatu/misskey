/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DropAndFusionGame } from 'misskey-bubble-game';
import type { ChallengeGameMode, ChallengeSettings } from './contracts.js';

export type ChallengeInput = { frame: number; sequence: number; operation: 'drop' | 'hold' | 'surrender'; x: number };

export class ChallengeEngine {
	public readonly game: DropAndFusionGame;
	public score = 0;
	public maxCombo = 0;
	public combo = 0;
	public annihilations = 0;
	public fragments = 0;
	public fragmentProgress = 0;
	public bonusPairs = 0;
	public bonusClears = 0;
	public bonusUnits = 0;
	public ended = false;
	public next: number[] = [];
	public hold: number | null = null;
	public sequence = 0;
	public readonly inputs: ChallengeInput[] = [];

	constructor(seed: string, public readonly stake: number, public readonly policy: ChallengeSettings, gameMode: ChallengeGameMode = 'normal', gameVersion = DropAndFusionGame.LATEST_GAME_VERSION) {
		this.game = new DropAndFusionGame({ seed, gameMode, gameVersion, bonusChancePercent: gameVersion >= 5 ? policy.bonusChancePercent : 0, getMonoRenderOptions: () => ({}) });
		this.game.on('changeScore', value => { this.score = value; });
		this.game.on('changeCombo', value => { this.combo = value; this.maxCombo = Math.max(this.maxCombo, value); });
		this.game.on('changeStock', value => { this.next = value.map(x => x.mono.level); });
		this.game.on('changeHolding', value => { this.hold = value?.mono.level ?? null; });
		this.game.on('gameOver', () => { this.ended = true; });
		this.game.on('bonusCleared', (_x, _y, level) => {
			if (level <= 0) return;
			this.bonusClears++;
			this.bonusUnits += level;
		});
		this.game.on('fusioned', (_x, _y, next, _score, isBonus) => {
			if (isBonus) { this.bonusPairs++; return; }
			if (next === null) this.annihilations++;
			if (gameVersion >= 5) return;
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
	public get baseEarned() { return Math.min(this.annihilations, this.policy.rewardMultiplier) * this.stake + this.fragments; }
	public get bonusAmount() { return this.game.GAME_VERSION >= 6 ? this.bonusUnits * Math.floor(this.stake / (this.game.GAME_VERSION >= 7 ? 100 : 20)) : this.bonusPairs * this.stake / 4; }
	public get earned() { return this.baseEarned + this.bonusAmount; }
	public get rewardLimit() { return this.stake * this.policy.rewardMultiplier + (this.game.GAME_VERSION < 5 ? this.fragmentCap : 0); }
	public tick() { if (!this.ended) this.game.tick(); }

	public input(sequence: number, operation: ChallengeInput['operation'], x = 225) {
		if (sequence <= this.sequence) return;
		if (sequence !== this.sequence + 1) throw new Error('操作を同期しています。再接続してください。');
		if (this.ended) return;
		this.inputs.push({ frame: this.game.frame, sequence, operation, x });
		this.sequence = sequence;
		if (operation === 'drop') this.game.drop(x);
		else if (operation === 'hold') this.game.hold();
		else this.game.surrender();
	}

	/** Replay client actions at their original frames; never accept a client score or reward. */
	public advance(inputs: ChallengeInput[], frame: number) {
		if (!Number.isSafeInteger(frame) || frame < 0 || frame > this.game.frame + 2400 || inputs.length > 256) throw new Error('操作記録の範囲が正しくありません。');
		let sequence = this.sequence;
		let previousFrame = this.game.frame;
		for (const input of inputs) {
			if (!Number.isSafeInteger(input.sequence) || !Number.isSafeInteger(input.frame) || input.frame < 0 || input.frame > frame || !['drop', 'hold', 'surrender'].includes(input.operation) || !Number.isFinite(input.x) || input.x < -1000 || input.x > 1450) throw new Error('操作記録が正しくありません。');
			if (input.sequence <= this.sequence) {
				const saved = this.inputs[input.sequence - 1];
				if (!saved || saved.frame !== input.frame || saved.operation !== input.operation || saved.x !== input.x) throw new Error('別の画面で操作されています。再接続してください。');
				continue;
			}
			if (input.sequence !== ++sequence || input.frame < previousFrame) throw new Error('操作記録が連続していません。');
			previousFrame = input.frame;
		}
		for (const input of inputs) {
			if (input.sequence <= this.sequence) continue;
			while (this.game.frame < input.frame && !this.ended) this.tick();
			if (this.ended) throw new Error('終了後の操作は受け付けられません。');
			this.input(input.sequence, input.operation, input.x);
		}
		while (this.game.frame < frame && !this.ended) this.tick();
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
			fragmentProgress: this.fragmentProgress,
			bonusPairs: this.bonusPairs, bonusAmount: this.bonusAmount,
			bonusClears: this.bonusClears, bonusUnits: this.bonusUnits,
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
