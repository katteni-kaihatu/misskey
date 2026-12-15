/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
export class KanaRemoveDebug1797275830874 {
	name = 'KanaRemoveDebug1797275830874';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "kana_round" DROP COLUMN "debug"');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "kana_round" ADD COLUMN "debug" boolean NOT NULL DEFAULT false');
	}
}
