/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
export class KanaRound1797272615988 {
	name = 'KanaRound1797272615988';

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "kana_round" (
			"id" uuid NOT NULL, "userId" varchar(32) NOT NULL, "authId" varchar(128) NOT NULL,
			"day" date NOT NULL, "answer" varchar(5) NOT NULL, "guesses" jsonb NOT NULL DEFAULT '[]',
			"debug" boolean NOT NULL DEFAULT false, "pending" boolean NOT NULL DEFAULT false,
			"receipt" integer, CONSTRAINT "PK_kana_round" PRIMARY KEY ("id"))`);
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_kana_user_day" ON "kana_round" ("userId", "day")');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_kana_auth_day" ON "kana_round" ("authId", "day")');
		await queryRunner.query('CREATE INDEX "IDX_kana_pending" ON "kana_round" ("pending") WHERE "pending" = true');
	}

	async down(queryRunner) {
		await queryRunner.query('DROP TABLE "kana_round"');
	}
}
