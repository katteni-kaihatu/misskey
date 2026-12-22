/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class DriveFileSizeBigint1797939256909 {
	name = 'DriveFileSizeBigint1797939256909';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "drive_file" ALTER COLUMN "size" TYPE bigint');
	}

	async down(queryRunner) {
		if ((await queryRunner.query('SELECT 1 FROM "drive_file" WHERE "size" > 2147483647 LIMIT 1')).length) {
			throw new Error('Cannot revert while Drive files exceed the integer size limit.');
		}
		await queryRunner.query('ALTER TABLE "drive_file" ALTER COLUMN "size" TYPE integer');
	}
}
