/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { FlightSimulation, replayFlight } from 'misskey-bubble-game/flight.js';
import { challengeSettingsParamDef, defaultChallengeSettings } from '../src/core/bubble-challenge/contracts.js';
import { flightReward, flightTerms, flightTiers } from '../src/core/bubble-challenge/flight.js';

test('shared flight replay reproduces earned gates at every difficulty and preserves immutable inputs', () => {
	class Pilot extends FlightSimulation {
		fly() {
			const gate = this.gates.find(gate => gate.x + 58 >= 77)!;
			if (this.state === 'ready' || (this.y > gate.gapY + 8 && this.vy >= 0)) this.flap();
			this.step();
		}
	}
	for (const level of [0, 1, 2]) {
		const game = new Pilot('release-replay-seed'); game.reset(level);
		while (game.state !== 'crashed' && game.frame < 2500 && game.score < 4) game.fly();
		const verified = replayFlight('release-replay-seed', level, game.frame, game.flaps);
		assert.equal(verified.score, game.score);
		assert.equal(verified.state, game.state);
		assert.ok(game.score > 0, `pilot should pass at least one gate at level ${level}`);
		assert.throws(() => replayFlight('release-replay-seed', level, game.frame, game.flaps.slice(1), { frame: game.frame, flaps: game.flaps }));
	}
});

test('flight validation rejects unbounded, retroactive, duplicate and post-crash inputs', () => {
	assert.throws(() => replayFlight('seed', 0, 1, [0, 0]));
	assert.throws(() => replayFlight('seed', 0, 1, [1]));
	assert.throws(() => replayFlight('seed', 0, 108001, []));
	assert.throws(() => replayFlight('seed', 0, 1, []));
	const game = new FlightSimulation('seed'); game.flap();
	while (game.state !== 'crashed') game.step();
	assert.throws(() => replayFlight('seed', 0, game.frame + 1, game.flaps));
	assert.equal(replayFlight('seed', 0, 0, []).score, 0);
});

test('flight settings compile with strict request validation', () => {
	const validate = new Ajv().compile(challengeSettingsParamDef);
	assert.equal(validate(defaultChallengeSettings), true);
	assert.equal(validate({ ...defaultChallengeSettings, flightTiers: [] }), false);
	assert.equal(validate({ ...defaultChallengeSettings, flightTiers: [{ stake: 100, percent: 0 }] }), false);
	assert.equal(validate({ ...defaultChallengeSettings, flightTiers: [{ stake: 100 }] }), false);
	assert.equal(validate({ ...defaultChallengeSettings, flightRewardMultiplier: 11 }), false);
});

test('each stake tier has its own difficulty level, unit reward and ceiling', () => {
	assert.deepEqual(flightTerms(defaultChallengeSettings, 100), { level: 0, unit: 3, rewardLimit: 500 });
	assert.deepEqual(flightTerms(defaultChallengeSettings, 200), { level: 1, unit: 10, rewardLimit: 1000 });
	assert.deepEqual(flightTerms(defaultChallengeSettings, 500), { level: 2, unit: 40, rewardLimit: 2500 });
	assert.equal(flightTerms(defaultChallengeSettings, 300), null);
});

test('levels follow ascending stakes regardless of the saved order', () => {
	const policy = { flightTiers: [{ stake: 500, percent: 8 }, { stake: 100, percent: 3 }, { stake: 100, percent: 50 }], flightRewardMultiplier: 5 };
	assert.deepEqual(flightTiers(policy), [{ stake: 100, percent: 3 }, { stake: 500, percent: 8 }]);
	assert.equal(flightTerms(policy, 500)?.level, 1);
});

test('rewards are whole elephants and never exceed the ceiling', () => {
	const terms = flightTerms(defaultChallengeSettings, 100)!;
	assert.equal(flightReward(terms, 0), 0);
	assert.equal(flightReward(terms, 33), 99);
	assert.equal(flightReward(terms, 34), 102);
	assert.equal(flightReward(terms, 100000), 500);
	assert.equal(flightReward(terms, -5), 0);
	assert.equal(flightReward(flightTerms({ flightTiers: [{ stake: 150, percent: 3 }], flightRewardMultiplier: 5 }, 150)!, 3), 12);
});
