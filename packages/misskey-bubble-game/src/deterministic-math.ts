/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import sin from '@stdlib/math-base-special-sin';
import cos from '@stdlib/math-base-special-cos';

// Injected into the isolated Matter bundle, never assigned to globalThis.Math.
const deterministicMath = Object.create(globalThis.Math) as Math;
deterministicMath.sin = sin;
deterministicMath.cos = cos;
export { deterministicMath as Math };
