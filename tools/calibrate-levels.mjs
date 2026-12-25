// Gate 3: Monotonic Lv.1-Lv.6 AI Calibration via 4-player Duplicate (2 Hi + 2 Lo, swapped seats!)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../rummy500-core.js');
const AI = require('../rummy500-ai.js');

const args = process.argv.slice(2);
const dealsIdx = args.indexOf('--deals');
const DEALS = dealsIdx !== -1 ? Number(args[dealsIdx + 1]) || 80 : 80;

function p95(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
}

function playDuplicateDeal(hiLv, loLv, seed, swap) {
  const rules = Core.normalizeRules({ playerCount: 4, targetScore: 500 });
  // Swap seats so hi occupies [0,2] in config A and [1,3] in config B (zero seat bias!)
  const levels = swap ? [loLv, hiLv, loLv, hiLv] : [hiLv, loLv, hiLv, loLv];
  let state = Core.createInitialState({ rules, dealer: 0, seed });
  let steps = 0;
  let illegalCount = 0;
  const times = [];

  while (state.phase !== 'over' && steps < 350) {
    const seat = state.currentPlayer;
    const lv = levels[seat];
    const vis = Core.buildVisibleState(state, seat);
    const t0 = performance.now();
    const act = AI.chooseAction(vis, lv, Core.makeRng((seed * 31) ^ (steps * 17) ^ seat));
    const dt = performance.now() - t0;
    times.push({ lv, dt });
    const res = Core.applyAction(state, act);
    if (!res.ok) {
      illegalCount++;
      // Fallback safe draw/discard to avoid hang during diagnostic
      const fb = state.phase === 'draw' ? { type: 'drawStock' } : { type: 'discard', card: state.hands[seat][0] };
      state = Core.applyAction(state, fb).state;
    } else {
      state = res.state;
    }
    steps++;
  }
  const hiSum = state.result.roundDelta.reduce((acc, v, s) => levels[s] === hiLv ? acc + v : acc, 0) / 2;
  const loSum = state.result.roundDelta.reduce((acc, v, s) => levels[s] === loLv ? acc + v : acc, 0) / 2;
  return { diff: hiSum - loSum, hiWin: hiSum > loSum ? 1 : hiSum === loSum ? 0.5 : 0, illegalCount, times };
}

const latencyByLv = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
const results = [];

for (let lo = 1; lo <= 5; lo++) {
  const hi = lo + 1;
  let totalDiff = 0;
  let totalWins = 0;
  let totalIllegal = 0;
  const totalGames = DEALS * 2;
  for (let d = 0; d < DEALS; d++) {
    const seed = 100000 + lo * 10000 + d;
    for (const swap of [false, true]) {
      const r = playDuplicateDeal(hi, lo, seed, swap);
      totalDiff += r.diff;
      totalWins += r.hiWin;
      totalIllegal += r.illegalCount;
      for (const t of r.times) latencyByLv[t.lv].push(t.dt);
    }
  }
  const avgDiff = totalDiff / totalGames;
  const winRate = (totalWins / totalGames) * 100;
  results.push({ pair: `L${hi} vs L${lo}`, avgDiff, winRate, totalIllegal });
  console.log(`${`L${hi} vs L${lo}`}: avgEV=${avgDiff >= 0 ? '+' : ''}${avgDiff.toFixed(2)} pts | win=${winRate.toFixed(1)}% | illegal=${totalIllegal}`);
}

const p95Summary = {};
for (let lv = 1; lv <= 6; lv++) {
  p95Summary[lv] = p95(latencyByLv[lv]);
  console.log(`Latency L${lv} P95: ${p95Summary[lv].toFixed(2)}ms (samples=${latencyByLv[lv].length})`);
}

let ok = true;
for (const r of results) {
  if (r.avgDiff <= 0) { console.error('FAIL non-monotonic EV:', r.pair, r.avgDiff); ok = false; }
  if (r.totalIllegal > 0) { console.error('FAIL illegal moves:', r.pair, r.totalIllegal); ok = false; }
}
for (let lv = 1; lv <= 5; lv++) {
  if (p95Summary[lv] > 400) { console.error(`FAIL L${lv} P95 > 400ms:`, p95Summary[lv]); ok = false; }
}
if (p95Summary[6] > 1000) { console.error(`FAIL L6 P95 > 1000ms:`, p95Summary[6]); ok = false; }
assert.ok(ok, 'Calibration gates failed');
console.log(`PASS calibrate-levels: deals=${DEALS}x2/pair, all 5 adjacent pairs monotonic > 0, L6 P95=${p95Summary[6].toFixed(2)}ms`);
