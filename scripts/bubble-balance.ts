/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
// Deterministic, limited-horizon samples, not an estimate of human win rates.
// pnpm --filter backend exec tsx ../../scripts/bubble-balance.ts 12 4 merge
import { ChallengeEngine } from '../packages/backend/src/core/bubble-challenge/engine.js';
import { defaultChallengeSettings } from '../packages/backend/src/core/bubble-challenge/contracts.js';
import seedrandom from 'seedrandom';

const samples = Number(process.argv[2] ?? 20);
const rows: object[] = [];
for (const chance of [Number(process.argv[3] ?? 4)]) for (const strategy of [process.argv[4] ?? 'random']) {
 const results: any[] = [];
 for (let seed = 0; seed < samples; seed++) {
  const engine = new ChallengeEngine(`clear-balance-${seed}`, 100, { ...defaultChallengeSettings, bonusChancePercent: chance }, 'normal', 6);
  const rng = seedrandom(`aim-${seed}`);
  let drops = 0, beforeAnnihilation = 0, earlyRecovery = false;
  try {
   while (!engine.ended && drops < 250 && engine.annihilations === 0) {
    for(let tick=0;tick<60 && !engine.ended;tick++) engine.tick();
    if(engine.bonusAmount >= 100 && engine.annihilations === 0) earlyRecovery=true;
    if(engine.ended || engine.annihilations > 0) break;
    const next = engine.next[0];
    let x = 45 + rng() * 360;
    if(strategy === 'merge') {
     const bodies = engine.game.engine.world.bodies.flatMap(body => {
      const mono = engine.game.monoDefinitions.find(m => m.id === body.label);
      return mono ? [{body, mono}] : [];
     });
     let best = -Infinity;
     for(let candidate = 50; candidate <= 400; candidate += 25) {
      const hits = bodies.filter(({body}) => body.bounds.min.x <= candidate && body.bounds.max.x >= candidate).sort((a,b)=>a.body.bounds.min.y-b.body.bounds.min.y);
      const top = hits[0];
      const floor = top?.body.bounds.min.y ?? 550;
      const score = next === 0 ? (top?.mono.level ?? 0) * 100 + floor / 50 : floor + (top?.mono.level === next ? 130 : 0);
      if(score > best) {best=score;x=candidate;}
     }
    }
    engine.input(engine.sequence+1, 'drop', x);drops++;
    beforeAnnihilation = engine.bonusAmount;
    if(beforeAnnihilation>=100) earlyRecovery=true;
   }
   results.push({ended:engine.ended,drops, bonus:engine.bonusAmount, annihilated:engine.annihilations>0, earlyRecovery, capped:drops>=250, clears:engine.bonusClears, units:engine.bonusUnits});
  } finally { engine.dispose(); }
 }
 const mean=(key:string)=>results.reduce((s,r)=>s+Number(r[key]),0)/samples;
 const row={chance,strategy,samples,meanDrops:mean('drops'),meanBonus:mean('bonus'),meanClears:mean('clears'),meanClearedLevel:results.reduce((s,r)=>s+r.units,0)/(results.reduce((s,r)=>s+r.clears,0)||1),lossRate:results.filter(r=>r.ended&&!r.annihilated&&r.bonus<100).length/samples,annihilationRate:mean('annihilated'),earlyRecoveryRate:mean('earlyRecovery'),capped:mean('capped')};
 rows.push(row); console.log(JSON.stringify(row));
}
