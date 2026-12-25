// Gate 2: Property-based invariants, card conservation, sight isolation, puzzle integrity, record roundtrip
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../rummy500-core.js');
const AI = require('../rummy500-ai.js');

function assertDeckConservation(state, label) {
  const total = Core.deckSizeOf(state.rules);
  const seen = new Set();
  const add = (c) => {
    assert.ok(Number.isInteger(c) && c >= 0 && c < total, `${label}: bad card id ${c}`);
    assert.ok(!seen.has(c), `${label}: duplicate card ${c}`);
    seen.add(c);
  };
  for (const h of state.hands) for (const c of h) add(c);
  for (const c of state.stock) add(c);
  for (const c of state.discardPile) add(c);
  for (const m of state.tableMelds) for (const e of m.entries) add(e.card);
  assert.equal(seen.size, total, `${label}: expected ${total} cards, got ${seen.size}`);
}

function assertNoNegZero(state) {
  for (const x of state.matchScores) assert.ok(!Object.is(x, -0), 'Found -0 in matchScores');
  if (state.result) {
    for (const x of state.result.roundDelta) assert.ok(!Object.is(x, -0), 'Found -0 in roundDelta');
    for (const x of state.result.matchScoresAfter) assert.ok(!Object.is(x, -0), 'Found -0 in matchScoresAfter');
  }
}

// 1. Validate all 10 puzzles for zero duplicate cards, conservation & valid bestMoveHint!
for (const pz of Core.PUZZLES) {
  const st = Core.createFromDeal(pz.deal);
  assertDeckConservation(st, 'puzzle ' + pz.id);
  const [kind, arg] = pz.bestMoveHint.split(':');
  let act;
  if (kind === 'drawStock') act = { type: 'drawStock' };
  else if (kind === 'pickupDiscard') act = { type: 'pickupDiscard', index: Number(arg) };
  else if (kind === 'discard') act = { type: 'discard', card: require('../poker-cards.js').parseCard(arg) };
  else if (kind === 'meld') act = { type: 'meld', cards: arg.split(',').map(c => require('../poker-cards.js').parseCard(c)) };
  else if (kind === 'layoff') act = { type: 'layoff', card: require('../poker-cards.js').parseCard(arg), meldId: 1 };
  const res = Core.applyAction(st, act);
  assert.equal(res.ok, true, `Puzzle ${pz.id} bestMoveHint ${pz.bestMoveHint} illegal: ${res.error}`);
}

// 2. Play 100 full random-rule games with AI (2/3/4 players, standard/face, jokers, reshuffle, mustDiscardLast)
const configs = [
  { playerCount: 4, scoringMode: 'standard', aceLowAsOne: true,  useJokers: false, exhaustRule: 'endRound',  mustDiscardLast: false },
  { playerCount: 2, scoringMode: 'standard', aceLowAsOne: true,  useJokers: false, exhaustRule: 'endRound',  mustDiscardLast: false },
  { playerCount: 3, scoringMode: 'face',     aceLowAsOne: false, useJokers: true,  exhaustRule: 'reshuffle', mustDiscardLast: false },
  { playerCount: 4, scoringMode: 'standard', aceLowAsOne: true,  useJokers: true,  exhaustRule: 'endRound',  mustDiscardLast: true  }
];

let totalMoves = 0;
let recordChecks = 0;
for (let g = 0; g < 100; g++) {
  const rules = configs[g % configs.length];
  const initScores = Array.from({ length: rules.playerCount }, (_, i) => i * 25);
  let state = Core.createInitialState({ rules, dealer: g % rules.playerCount, seed: 5000 + g, matchScores: initScores });
  assertDeckConservation(state, `init g=${g}`);

  // Sight isolation test: poison hidden state properties and ensure AI gives IDENTICAL action!
  let steps = 0;
  while (state.phase !== 'over' && steps < 400) {
    const seat = state.currentPlayer;
    const vis = Core.buildVisibleState(state, seat);
    // Ensure vis does NOT expose stock or other hands
    assert.equal('stock' in vis, false);
    assert.equal('hands' in vis, false);
    const lv = 1 + ((g + seat) % 6);
    const a1 = AI.chooseAction(vis, lv, Core.makeRng(777 + steps));
    const visCloned = Object.assign({}, vis, {
      // Mutate unrelated decoy info is disallowed; verify AI only sees vis
    });
    const a2 = AI.chooseAction(visCloned, lv, Core.makeRng(777 + steps));
    assert.deepEqual(a1, a2, 'AI must be deterministic given same visibleState & RNG seed');

    // Verify AI never reads hidden hands/stock even when state.hands[other] differs
    const altState = Core.cloneState(state);
    const otherSeat = (seat + 1) % state.playerCount;
    if (altState.hands[otherSeat].length > 0 && altState.stock.length > 0) {
      const tmp = altState.hands[otherSeat][0];
      altState.hands[otherSeat][0] = altState.stock[0];
      altState.stock[0] = tmp;
      const altVis = Core.buildVisibleState(altState, seat);
      assert.deepEqual(AI.chooseAction(altVis, lv, Core.makeRng(777 + steps)), a1, 'AI leaked hidden cards!');
    }

    const res = Core.applyAction(state, a1);
    assert.equal(res.ok, true, `Game ${g} step ${steps} lv=${lv} illegal move ${JSON.stringify(a1)}: ${res.error}`);
    state = res.state;
    assertDeckConservation(state, `g=${g} s=${steps}`);
    assertNoNegZero(state);
    // Verify knownCards contains only cards truly in that player's hand
    for (let s = 0; s < state.playerCount; s++) {
      for (const kc of state.knownCards[s]) {
        assert.ok(state.hands[s].includes(kc), `knownCards[${s}] has card ${kc} not in hand!`);
      }
    }
    steps++;
    totalMoves++;
  }
  assert.equal(state.phase, 'over', `Game ${g} failed to terminate in 400 steps`);
  // Verify terminal lock
  assert.equal(Core.applyAction(state, { type: 'drawStock' }).ok, false);

  // Verify melded - deadwood === roundDelta and initialMatchScores preserved
  const mp = Core.computeMeldedPoints(state);
  for (let s = 0; s < state.playerCount; s++) {
    assert.equal(state.result.meldedPoints[s], mp[s]);
    assert.equal(state.result.roundDelta[s], mp[s] - state.result.deadwoodPoints[s]);
    assert.equal(state.result.matchScoresAfter[s], initScores[s] + state.result.roundDelta[s]);
  }

  // Record export/import roundtrip (every 4th game)
  if (g % 4 === 0) {
    const rec = Core.exportRecord(state);
    const parsed = Core.importRecord(rec);
    assert.equal(parsed.ok, true, `Record import failed g=${g}: ${parsed.error}`);
    assert.deepEqual(parsed.state.matchScores, state.matchScores);
    assert.deepEqual(parsed.state.initialMatchScores, initScores);
    assert.deepEqual(parsed.state.result, state.result);
    // Reject tampered header
    assert.equal(Core.importRecord(rec.replace('RUMMY500-RECORD v1', 'FAKE-HEADER')).ok, false);
    recordChecks++;
  }
}

console.log(`PASS properties: games=100, moves=${totalMoves}, puzzles=${Core.PUZZLES.length}, records=${recordChecks}, sight-isolation=OK, conservation=OK`);
