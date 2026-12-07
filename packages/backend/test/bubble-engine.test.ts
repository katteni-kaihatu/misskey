/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { DropAndFusionGame } from 'misskey-bubble-game';
import { ChallengeEngine } from '../src/core/bubble-challenge/engine.js';
import { challengeGameModes, challengeSettingsParamDef, defaultChallengeSettings } from '../src/core/bubble-challenge/contracts.js';

test('control panel settings compile with strict request validation', () => {
	const validate = new Ajv().compile(challengeSettingsParamDef);
	assert.equal(validate(defaultChallengeSettings), true);
	assert.equal(validate({ ...defaultChallengeSettings, fragmentPercent: 40 }), true);
	assert.equal(validate({ ...defaultChallengeSettings, fragmentPercent: 100 }), true);
	assert.equal(validate({ ...defaultChallengeSettings, fragmentPercent: 101 }), false);
	assert.equal(validate({ ...defaultChallengeSettings, fragmentPercent: -1 }), false);
	assert.equal(validate({ ...defaultChallengeSettings, stakes: [100, 100] }), false);
	assert.equal(validate({ ...defaultChallengeSettings, rewardMultiplier: 11 }), false);
});

test('a 40 percent fragment allowance is included in the reward ceiling', () => {
	const engine = new ChallengeEngine('forty-percent-test', 200, { ...defaultChallengeSettings, fragmentPercent: 40 });
	try {
		const medium = engine.game.monoDefinitions.find(x => x.level === 4)!;
		for (let i = 0; i < 1000; i++) engine.game.emit('fusioned', 0, 0, medium, 8);
		assert.equal(engine.fragments, 80);
		assert.equal(engine.earned, 80);
		for (let i = 0; i < 6; i++) engine.game.emit('fusioned', 0, 0, null, 1024);
		assert.equal(engine.earned, 1080);
		assert.equal(engine.rewardLimit, 1080);
	} finally { engine.dispose(); }
});

test('fragments unlock before any maximum bubble, and each tier has its own cap', () => {
	for (const stake of [100, 200, 500]) {
		const engine = new ChallengeEngine('fragment-test', stake, { ...defaultChallengeSettings });
		const medium = engine.game.monoDefinitions.find(x => x.level === 4)!;
		for (let i = 0; i < 8; i++) engine.game.emit('fusioned', 0, 0, medium, 8);
		assert.equal(engine.annihilations, 0);
		assert.equal(engine.fragments, 1);
		engine.game.emit('changeCombo', 5);
		for (let i = 0; i < 8; i++) engine.game.emit('fusioned', 0, 0, medium, 8);
		assert.equal(engine.fragments, 3);
		for (let i = 0; i < 1000; i++) engine.game.emit('fusioned', 0, 0, medium, 8);
		assert.equal(engine.fragments, stake / 10);
		assert.equal(engine.earned, stake / 10);
		engine.dispose();
	}
});

test('annihilation payout stops at five stakes without dropping earned fragments', () => {
	const engine = new ChallengeEngine('cap-test', 200, { ...defaultChallengeSettings });
	for (let i = 0; i < 20; i++) engine.game.emit('fusioned', 0, 0, null, 1024);
	assert.equal(engine.annihilations, 20);
	assert.equal(engine.earned, 1002);
	assert.equal(engine.rewardLimit, 1020);
	engine.dispose();
});

test('server replay retains ordered hold and drop operations on the same frame', () => {
	const engine = new ChallengeEngine('server-replay-test', 100, { ...defaultChallengeSettings });
	for (let i = 0; i < 8; i++) {
		for (let frame = 0; frame < 60; frame++) engine.tick();
		engine.input(engine.sequence + 1, 'hold');
		engine.input(engine.sequence + 1, 'drop', 50 + i * 45);
	}
	for (let frame = 0; frame < 120; frame++) engine.tick();
	const replay = new ChallengeEngine('server-replay-test', 100, { ...defaultChallengeSettings });
	replay.restore(engine.inputs, engine.game.frame);
	const snapshot = (value: ChallengeEngine) => {
		const state = value.snapshot();
		return { ...state, bodies: state.bodies.map(({ id: _id, ...body }) => body) };
	};
	assert.deepEqual(snapshot(replay), snapshot(engine));
	const before = engine.inputs.length;
	engine.input(engine.sequence, 'drop', 50);
	assert.equal(engine.inputs.length, before);
	assert.throws(() => engine.input(engine.sequence + 2, 'drop', 50));
	engine.dispose(); replay.dispose();
});

for (const gameMode of challengeGameModes) test(`${gameMode}: batched client physics matches server replay and preserves rewards`, () => {
	const seed = 'same-client-ux';
	const client = new DropAndFusionGame({ seed, gameMode, getMonoRenderOptions: () => ({}) });
	const server = new ChallengeEngine(seed, 200, defaultChallengeSettings, gameMode);
	client.start();
	try {
		for (let frame = 0; frame < 480; frame++) {
			if (frame % 60 === 30) { client.hold(); client.drop(70 + frame % 300); }
			client.tick();
			if (frame % 100 === 99) {
				const inputs = client.getLogs().map((log, index) => ({ ...log, sequence: index + 1, x: log.operation === 'drop' ? log.x : 225 }));
				server.advance(inputs, client.frame);
				server.advance(inputs, client.frame); // A lost acknowledgement may repeat the whole batch.
			}
		}
		client.surrender();
		server.advance(client.getLogs().map((log, index) => ({ ...log, sequence: index + 1, x: log.operation === 'drop' ? log.x : 225 })), client.frame);
		assert.equal(server.ended, true);
		assert.deepEqual(server.game.getLogs(), client.getLogs());
		const bodies = (game: DropAndFusionGame) => game.engine.world.bodies.map(body => ({ label: body.label, position: body.position, angle: body.angle }));
		assert.deepEqual(bodies(server.game), bodies(client));
		const reward = new ChallengeEngine(seed, 200, defaultChallengeSettings, gameMode);
		for (let i = 0; i < 8; i++) reward.game.emit('fusioned', 0, 0, null, 0);
		assert.equal(reward.earned, 1001);
		reward.dispose();
	} finally { client.dispose(); server.dispose(); }
});

test('conflicting, missing, retroactive and oversized client operations fail before replay', () => {
	const server = new ChallengeEngine('invalid-records', 100, defaultChallengeSettings);
	try {
		const first = { frame: 30, sequence: 1, operation: 'drop' as const, x: 225 };
		server.advance([first], 60);
		for (const [inputs, frame] of [
			[[{ ...first, x: 10 }], 60],
			[[{ ...first, sequence: 3, frame: 70 }], 100],
			[[{ ...first, sequence: 2, frame: 10 }], 100],
			[[], 10000],
		] as const) {
			assert.throws(() => server.advance([...inputs], frame));
			assert.equal(server.game.frame, 60);
			assert.equal(server.sequence, 1);
		}
	} finally { server.dispose(); }
});
