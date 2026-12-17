/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
// Only the pure rules are shared. Account data and transfers stay in the server endpoint.
export { isBoard, japanDay, play, prize, routes, side, start, matches } from '../../../backend/src/core/irodori-game.js';
export type { Board } from '../../../backend/src/core/irodori-game.js';
