/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * @typedef {import('typeorm').MigrationInterface} MigrationInterface
 * @typedef {import('typeorm').QueryRunner} QueryRunner
 */

/**
 * @class
 * @implements {MigrationInterface}
 */
export class MusicHistory1797059288118 {
    name = 'MusicHistory1797059288118'

    /**
     * @param {QueryRunner} queryRunner
     */
    async up(queryRunner) {
        await queryRunner.query(`CREATE TABLE "music_history_setting" ("userId" character varying(32) NOT NULL, "visibility" character varying(16) NOT NULL DEFAULT 'off', "generation" uuid NOT NULL, "lastPolledAt" TIMESTAMP WITH TIME ZONE, "lastTrackKey" character varying(64), CONSTRAINT "PK_0081fde6681640e89bd2db83bc2" PRIMARY KEY ("userId"))`);
        await queryRunner.query(`CREATE INDEX "IDX_171fe98fdfa1a64197833655f9" ON "music_history_setting"  ("lastPolledAt") `);
        await queryRunner.query(`CREATE TABLE "music_history_entry" ("id" character varying(32) NOT NULL, "userId" character varying(32) NOT NULL, "playedAt" TIMESTAMP WITH TIME ZONE NOT NULL, "track" jsonb NOT NULL, "visibility" character varying(16) NOT NULL, CONSTRAINT "PK_e63ac180da611f4fd5f2cd750ae" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_461d37ca36129273936a2a0d11" ON "music_history_entry"  ("userId", "id") `);
        await queryRunner.query(`CREATE TABLE "music_history_reaction" ("id" character varying(32) NOT NULL, "userId" character varying(32) NOT NULL, "entryId" character varying(32) NOT NULL, "reaction" character varying(128) NOT NULL, CONSTRAINT "PK_54e118432e74046e13e489093f0" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_792e1e8ffe6f6b2d9d22d5ebb8" ON "music_history_reaction"  ("userId") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_b7eafdfabc3b718a84dabb10bc" ON "music_history_reaction"  ("entryId", "userId") `);
        await queryRunner.query(`ALTER TABLE "music_history_setting" ADD CONSTRAINT "FK_0081fde6681640e89bd2db83bc2" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "music_history_entry" ADD CONSTRAINT "FK_91b2ad47e31e684b435a97a758a" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "music_history_reaction" ADD CONSTRAINT "FK_792e1e8ffe6f6b2d9d22d5ebb87" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "music_history_reaction" ADD CONSTRAINT "FK_889cd7af06fabe3a3b2ca3bce03" FOREIGN KEY ("entryId") REFERENCES "music_history_entry"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    /**
     * @param {QueryRunner} queryRunner
     */
    async down(queryRunner) {
        await queryRunner.query(`ALTER TABLE "music_history_reaction" DROP CONSTRAINT "FK_889cd7af06fabe3a3b2ca3bce03"`);
        await queryRunner.query(`ALTER TABLE "music_history_reaction" DROP CONSTRAINT "FK_792e1e8ffe6f6b2d9d22d5ebb87"`);
        await queryRunner.query(`ALTER TABLE "music_history_entry" DROP CONSTRAINT "FK_91b2ad47e31e684b435a97a758a"`);
        await queryRunner.query(`ALTER TABLE "music_history_setting" DROP CONSTRAINT "FK_0081fde6681640e89bd2db83bc2"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_b7eafdfabc3b718a84dabb10bc"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_792e1e8ffe6f6b2d9d22d5ebb8"`);
        await queryRunner.query(`DROP TABLE "music_history_reaction"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_461d37ca36129273936a2a0d11"`);
        await queryRunner.query(`DROP TABLE "music_history_entry"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_171fe98fdfa1a64197833655f9"`);
        await queryRunner.query(`DROP TABLE "music_history_setting"`);
    }
}
