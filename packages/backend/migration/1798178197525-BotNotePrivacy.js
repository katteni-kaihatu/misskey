/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class BotNotePrivacy1798178197525 {
    name = 'BotNotePrivacy1798178197525'

    async up(queryRunner) {
        await queryRunner.query('ALTER TABLE "user_profile" ADD "botNotePolicy" jsonb');
    }

    async down(queryRunner) {
        await queryRunner.query('ALTER TABLE "user_profile" DROP COLUMN "botNotePolicy"');
    }
}
