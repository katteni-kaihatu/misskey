/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class NotePostingClient1798000180468 {
	name = 'NotePostingClient1798000180468';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "note" ADD "postingClient" character varying(128)');
		await queryRunner.query('ALTER TABLE "note_draft" ADD "postingClient" character varying(128)');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "note_draft" DROP COLUMN "postingClient"');
		await queryRunner.query('ALTER TABLE "note" DROP COLUMN "postingClient"');
	}
}
