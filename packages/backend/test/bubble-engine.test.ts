/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { DropAndFusionGame, ELEPHANT_MONO } from 'misskey-bubble-game';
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
	const engine = new ChallengeEngine('forty-percent-test', 200, { ...defaultChallengeSettings, fragmentPercent: 40 }, 'normal', 3);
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
		const engine = new ChallengeEngine('fragment-test', stake, { ...defaultChallengeSettings }, 'normal', 3);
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
	const engine = new ChallengeEngine('cap-test', 200, { ...defaultChallengeSettings }, 'normal', 3);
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
	const client = new DropAndFusionGame({ seed, gameMode, bonusChancePercent: defaultChallengeSettings.bonusChancePercent, getMonoRenderOptions: () => ({}) });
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
		assert.equal(reward.earned, 1000);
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


test('the current overflow sensor follows the red rim while old replays retain their original boundary', () => {
	for (const version of [3, 4, 5, 6, 7, 8]) {
		const game = new DropAndFusionGame({ seed: 'rim', gameMode: 'normal', gameVersion: version });
		const Matter = (game as any).matter;
		game.start();
		const sensor = game.engine.world.bodies.find(body => body.label === '_overflow_')!;
		assert.equal(sensor.bounds.max.y, version === 3 ? 100 : 50);
		let ended = false;
		game.on('gameOver', () => { ended = true; });
		const one = game.monoDefinitions.find(mono => mono.level === 1)!;
		const two = game.monoDefinitions.find(mono => mono.level === 2)!;
		Matter.Composite.add(game.engine.world, [Matter.Bodies.circle(200, 85, 16, { label: one.id }), Matter.Bodies.circle(220, 100, 20, { label: two.id })]);
		for (let i = 0; i < 4; i++) game.tick();
		assert.equal(ended, version === 3, 'contact below the red rim must remain playable');
		game.dispose();
	}
});

test('elephant pairs pay a quarter of the stake without a fragment cap or an annihilation', () => {
	const engine = new ChallengeEngine('elephant', 101, { ...defaultChallengeSettings, bonusChancePercent: 100 }, 'normal', 5);
	try {
		assert.ok(engine.game.monoDefinitions.some(mono => mono.id === ELEPHANT_MONO.id));
		for (let i = 0; i < 30; i++) engine.tick();
		engine.input(1, 'drop', 225);
		for (let i = 0; i < 60; i++) engine.tick();
		engine.input(2, 'drop', 225);
		for (let i = 0; i < 120; i++) engine.tick();
		assert.equal(engine.bonusPairs, 1);
		assert.equal(engine.earned, 25.25);
		assert.equal(engine.annihilations, 0);
		for (let i = 0; i < 100; i++) engine.game.emit('fusioned', 0, 0, null, 0, true);
		assert.equal(engine.bonusPairs, 101);
		assert.equal(engine.earned, 2550.25);
	} finally { engine.dispose(); }
	const free = new DropAndFusionGame({ seed: 'free', gameMode: 'normal' });
	assert.equal(free.monoDefinitions.some(mono => mono.isBonus), false);
	free.dispose();
});


test('crossing the red rim after another bubble contact ends a new game', () => {
	const game = new DropAndFusionGame({ seed: 'crossed-rim', gameMode: 'normal' });
	const Matter = (game as any).matter;
	game.start();
	let ended = false;
	game.on('gameOver', () => { ended = true; });
	const [one, two] = [1, 2].map(level => game.monoDefinitions.find(mono => mono.level === level)!);
	Matter.Composite.add(game.engine.world, [Matter.Bodies.circle(200, 48, 16, { label: one.id }), Matter.Bodies.circle(220, 70, 20, { label: two.id })]);
	for (let i = 0; i < 4; i++) game.tick();
	assert.equal(ended, true);
	game.dispose();
});

test('displaying the recipe cannot change seeded stock or later draws', () => {
	const first = new DropAndFusionGame({ seed: 'recipe', gameMode: 'normal', bonusChancePercent: 4, getMonoRenderOptions: () => ({}) });
	const second = new DropAndFusionGame({ seed: 'recipe', gameMode: 'normal', bonusChancePercent: 4, getMonoRenderOptions: () => ({}) });
	let firstStock: number[] = [], secondStock: number[] = [];
	first.on('changeStock', value => { firstStock = value.map(item => item.mono.level); });
	second.on('changeStock', value => { secondStock = value.map(item => item.mono.level); });
	first.start(); second.start();
	first.monoDefinitions.filter(mono => !mono.isBonus).sort((a, b) => a.level - b.level);
	for (let i = 0; i < 10; i++) {
		for (let frame = 0; frame < 60; frame++) { first.tick(); second.tick(); }
		first.drop(225); second.drop(225);
		assert.deepEqual(firstStock, secondStock);
	}
	first.dispose(); second.dispose();
});


for (const stake of [100, 200, 500, 119]) test(`one elephant clears its first target for integer level rewards at stake ${stake}`, () => {
	for (let level = 1; level <= 10; level++) {
		const engine = new ChallengeEngine('clear-test', stake, { ...defaultChallengeSettings, bonusChancePercent: 100 });
		const Matter = (engine.game as any).matter;
		try {
			const target = engine.game.monoDefinitions.find(mono => mono.level === level)!;
			Matter.Composite.add(engine.game.engine.world, [Matter.Bodies.circle(200, 300, 24, { label: ELEPHANT_MONO.id }), Matter.Bodies.circle(230, 300, 20, { label: target.id })]);
			for (let i = 0; i < 10; i++) engine.tick();
			assert.equal(engine.bonusClears, 1);
			assert.equal(engine.bonusUnits, level);
			assert.equal(engine.earned, Math.floor(stake / 100) * level);
			assert.equal(engine.annihilations, 0);
			assert.equal(engine.score, 0);
			assert.equal(engine.snapshot().bodies.length, 0);
		} finally { engine.dispose(); }
	}
});

test('walls do not consume elephants; touching another elephant clears both without reward', () => {
	const engine = new ChallengeEngine('wall-test', 100, { ...defaultChallengeSettings, bonusChancePercent: 100 });
	try {
		for (let i = 0; i < 30; i++) engine.tick();
		engine.input(1, 'drop', 225);
		for (let i = 0; i < 180; i++) engine.tick();
		assert.equal(engine.snapshot().bodies.length, 1);
		engine.input(2, 'drop', 225);
		for (let i = 0; i < 180; i++) engine.tick();
		assert.equal(engine.snapshot().bodies.length, 0);
		assert.equal(engine.bonusClears, 0);
		assert.equal(engine.earned, 0);
	} finally { engine.dispose(); }
});

test('one elephant cannot clear multiple targets or revive a consumed pending fusion', () => {
	const engine = new ChallengeEngine('pending-fusion', 100, { ...defaultChallengeSettings, bonusChancePercent: 100 });
	const Matter = (engine.game as any).matter;
	try {
		const heart = engine.game.monoDefinitions.find(mono => mono.level === 1)!;
		Matter.Composite.add(engine.game.engine.world, [Matter.Bodies.circle(210, 300, 16, { label: heart.id }), Matter.Bodies.circle(235, 300, 16, { label: heart.id })]);
		engine.tick();
		Matter.Composite.add(engine.game.engine.world, Matter.Bodies.circle(181, 300, 24, { label: ELEPHANT_MONO.id }));
		for (let i = 0; i < 20; i++) engine.tick();
		assert.equal(engine.bonusClears, 1);
		assert.equal(engine.earned, 1);
		assert.equal(engine.snapshot().bodies.length, 1);
		assert.equal(engine.snapshot().bodies[0].level, 1);
	} finally { engine.dispose(); }
});


test('v6 games retain the previous clear bonus while new games pay one fifth', () => {
	for (const version of [6, 7]) {
		const engine = new ChallengeEngine('reward-version', 100, { ...defaultChallengeSettings }, 'normal', version);
		try {
			engine.game.emit('bonusCleared', 0, 0, 10);
			assert.equal(engine.earned, version === 6 ? 50 : 10);
		} finally { engine.dispose(); }
	}
});


for (const gameMode of challengeGameModes) test(`${gameMode}: native trig differences cannot alter new physics`, () => {
	const run = () => {
		const game = new DropAndFusionGame({ seed: 'cross-runtime', gameMode, bonusChancePercent: 2, getMonoRenderOptions: () => ({}) });
		game.start();
		try {
			for (let frame = 0; frame < 2400; frame++) {
				if (frame % 60 === 30) game.drop(70 + frame % 300);
				game.tick();
			}
			return game.engine.world.bodies.map(body => [body.label, body.position.x, body.position.y, body.angle]);
		} finally { game.dispose(); }
	};
	const expected = run();
	const nativeSin = Math.sin, nativeCos = Math.cos;
	try {
		Math.sin = Math.cos = () => { throw new Error('Native trig must not be used for version 8 physics'); };
		assert.deepEqual(run(), expected);
	} finally { Math.sin = nativeSin; Math.cos = nativeCos; }
});
