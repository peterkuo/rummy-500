// 1,000-game headless state-machine stress test & KNOWN_BUGS invariant checks for rummy-500
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../rummy500-core.js');
const AI = require('../rummy500-ai.js');

const RULE_CONFIGS = [
  { playerCount: 4, scoringMode: 'standard', aceLowAsOne: true,  aceHighLow: true,  useJokers: false, exhaustRule: 'endRound',  mustDiscardLast: false, targetScore: 500 },
  { playerCount: 2, scoringMode: 'standard', aceLowAsOne: true,  aceHighLow: true,  useJokers: false, exhaustRule: 'endRound',  mustDiscardLast: false, targetScore: 500 },
  { playerCount: 3, scoringMode: 'face',     aceLowAsOne: false, aceHighLow: false, useJokers: true,  exhaustRule: 'reshuffle', mustDiscardLast: false, targetScore: 300 },
  { playerCount: 4, scoringMode: 'standard', aceLowAsOne: true,  aceHighLow: true,  useJokers: true,  exhaustRule: 'endRound',  mustDiscardLast: true,  targetScore: 200 }
];

function countAndValidateDeck(state) {
  const expected = Core.deckSizeOf(state.rules);
  const seen = new Set();
  const add = c => {
    assert.equal(Number.isInteger(c), true, `[#4] Non-integer card id: ${c}`);
    assert.equal(c >= 0 && c < expected, true, `[#4] Out-of-range card id: ${c}`);
    assert.equal(seen.has(c), false, `[#4] Duplicate card id: ${c}`);
    seen.add(c);
  };
  for (const h of state.hands) for (const c of h) add(c);
  for (const c of state.stock) add(c);
  for (const c of state.discardPile) add(c);
  for (const m of state.tableMelds) for (const e of m.entries) add(e.card);
  return seen.size;
}

function assertSanitizedStrict(state, payload, targetSeat) {
  const isValidSeat = Number.isInteger(targetSeat) && targetSeat >= 0 && targetSeat < state.playerCount;
  assert.equal(payload.stock.length, 0, '[#8] Sanitized stock must be empty');
  assert.equal(payload.stockCount, state.stock.length, '[#14] Sanitized stockCount must match real stock');
  assert.equal(payload.seed, 0, '[#13] Sanitized seed must be redacted');
  assert.equal(payload.initialHands.length, 0, '[#30] initialHands must be empty');
  assert.equal(payload.initialStock.length, 0, '[#30] initialStock must be empty');
  assert.equal(payload.initialDiscard.length, 0, '[#30] initialDiscard must be empty');
  assert.equal(payload.appliedReqIds.length, 0, '[#13] appliedReqIds must be empty');
  for (let s = 0; s < state.playerCount; s++) {
    assert.equal(payload.handCounts[s], state.hands[s].length, '[#14] handCounts mismatch');
    if (isValidSeat && s === targetSeat) {
      assert.deepEqual(payload.hands[s], state.hands[s], '[#8] Own hand missing in sanitized state');
    } else {
      assert.equal(payload.hands[s].length, 0, `[#8] Seat ${s} hand leaked to ${targetSeat}`);
    }
  }
  if (!isValidSeat || targetSeat !== state.currentPlayer) {
    assert.equal(payload.mustUseCard, null, '[#13] mustUseCard leaked');
  }
  for (const mv of payload.moves) {
    if (mv.type === 'drawStock' && mv.seat !== (isValidSeat ? targetSeat : -1)) {
      assert.equal(mv.card, -1, `[#24/#26] Opponent drawStock card leaked: ${mv.card}`);
    }
  }
  assert.equal('cryptoProof' in payload, false, '[#19] cryptoProof leaked');
  assert.equal('proof' in payload, false, '[#19] proof leaked');
  assert.equal('proofBundle' in payload, false, '[#19] proofBundle leaked');
  assert.equal('undoStack' in payload, false, '[#11] undoStack leaked');
  assert.equal('redoStack' in payload, false, '[#11] redoStack leaked');
  // [#14] buildVisibleState on sanitized snapshot must retain accurate stockCount
  const vis = Core.buildVisibleState(payload, targetSeat);
  assert.equal(vis.stockCount, state.stock.length, '[#14] buildVisibleState lost stockCount');
}

// --- Explicit targeted regression checks for KNOWN_BUGS.md (#14, #15, #17, #19, #20, #24, #26) ---
{
  const s0 = Core.createInitialState({ rules: RULE_CONFIGS[0], seed: 1234 });
  // #17 NaN / Infinity / boolean / null / '' rejection
  assert.equal(Core.applyAction(s0, { type: 'pickupDiscard', seat: 0, index: NaN }).ok, false);
  assert.equal(Core.applyAction(s0, { type: 'pickupDiscard', seat: 0, index: Infinity }).ok, false);
  assert.equal(Core.applyAction(s0, { type: 'drawStock', seat: '' }).ok, false);
  assert.equal(Core.applyAction(s0, { type: 'drawStock', seat: false }).ok, false);
  // #24 forcedCard absent from stock rejected
  const cardInHand = s0.hands[s0.currentPlayer][0];
  assert.equal(Core.applyAction(s0, { type: 'drawStock', seat: s0.currentPlayer, forcedCard: cardInHand }).ok, false);
  // #20 seat 0 preserved in sanitizeStateForPlayer (not treated as falsy)
  const san0 = Core.sanitizeStateForPlayer(s0, 0);
  assertSanitizedStrict(s0, san0, 0);
  assert.equal(san0.hands[0].length, s0.hands[0].length);
  // #26 spectator -1 sees zero cards
  const sanSpec = Core.sanitizeStateForPlayer(s0, -1);
  assertSanitizedStrict(s0, sanSpec, -1);
  // #19 extra injected secret fields stripped
  const poisoned = Object.assign({}, s0, { cryptoProof: { k: 'secret' }, undoStack: [{}], redoStack: [{}] });
  assertSanitizedStrict(s0, Core.sanitizeStateForPlayer(poisoned, 1), 1);
  // #17 importRecord NaN card rejected
  const rec = Core.exportRecord(s0);
  assert.equal(Core.importRecord(rec.replace(/"C[A-Z0-9]+"|"D[A-Z0-9]+"|"H[A-Z0-9]+"|"S[A-Z0-9]+"/, 'null')).ok, false);
  // #15 terminal reqId idempotency runs before phase === 'over' check
  const sEnd = Core.createFromDeal({
    rules: RULE_CONFIGS[1], currentPlayer: 0, phase: 'play',
    hands: [[0, 1, 2], [13, 14]], discardPile: [26], stock: [39]
  });
  const endRes = Core.applyAction(sEnd, { type: 'meld', seat: 0, cards: [0, 1, 2], reqId: 'term_req_1' });
  assert.equal(endRes.ok, true);
  assert.equal(endRes.state.phase, 'over');
  const dupEnd = Core.applyAction(endRes.state, { type: 'meld', seat: 0, cards: [0, 1, 2], reqId: 'term_req_1' });
  assert.equal(dupEnd.ok, true);
  assert.equal(dupEnd.duplicate, true);
  assert.deepEqual(dupEnd.state, endRes.state);
  const badEnd = Core.applyAction(endRes.state, { type: 'drawStock', seat: 0, reqId: 'term_req_new' });
  assert.equal(badEnd.ok, false);
  assert.equal(badEnd.error, 'game_over');
  // #15 stale seq / controllerEpoch ignored even when phase === 'over'
  const bumped = Core.bumpControllerEpoch(endRes.state);
  const staleRes = Core.applyAction(bumped, { type: 'drawStock', seat: 0, controllerEpoch: bumped.controllerEpoch - 1 });
  assert.equal(staleRes.ok, true);
  assert.equal(staleRes.stale, true);
  assert.equal(Core.applyAction(bumped, { type: 'drawStock', seat: 0, seq: bumped.seq - 1 }).stale, true);
}

const lastTerminalReq = new Map();

const adapter = {
  createGame(seed) {
    const rules = RULE_CONFIGS[seed % RULE_CONFIGS.length];
    const initScores = Array.from({ length: rules.playerCount }, (_, i) => (seed + i * 17) % 120);
    return Core.createInitialState({ rules, dealer: seed % rules.playerCount, seed, matchScores: initScores });
  },

  getTotalResources(state) {
    return countAndValidateDeck(state);
  },

  isGameOver(state) {
    return state.phase === 'over';
  },

  getCurrentActor(state) {
    return state.currentPlayer;
  },

  generateRandomAction(state, actorId, rngSeed) {
    const vis = Core.buildVisibleState(state, actorId);
    const rng = Core.makeRng(rngSeed);
    const lv = 1 + (rngSeed % 6);
    const aiAct = AI.chooseAction(vis, lv, rng);
    if (aiAct) return aiAct;
    return { type: 'drawStock', seat: actorId };
  },

  applyAction(state, action) {
    const res = Core.applyAction(state, action);
    assert.equal(res.ok, true, `Illegal action ${JSON.stringify(action)}: ${res.error}`);
    if (res.state.phase === 'over' && action.reqId && !res.duplicate && !res.stale) {
      lastTerminalReq.set(res.state.seed, { reqId: action.reqId, action });
    }
    return res.state;
  },

  simulateReconnectTakeover(state, actorId) {
    const prevEpoch = state.controllerEpoch || 0;
    const bumped = Core.bumpControllerEpoch(state);
    assert.equal(bumped.controllerEpoch, prevEpoch + 1, '[#3] controllerEpoch must increment');
    // Stale action from old controllerEpoch MUST be discarded
    const stale = Core.applyAction(bumped, { type: 'drawStock', seat: actorId, controllerEpoch: prevEpoch });
    assert.equal(stale.ok, true);
    assert.equal(stale.stale, true);
    assert.equal(JSON.stringify(stale.state), JSON.stringify(bumped));
    return bumped;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, playerId) {
    const payload = Core.sanitizeStateForPlayer(state, playerId);
    assertSanitizedStrict(state, payload, playerId);
    // Also verify spectator sanitization periodically
    assertSanitizedStrict(state, Core.sanitizeStateForPlayer(state, -1), -1);
    return payload;
  },

  deriveUIState(state, actorId) {
    // Non-mutating read path mirroring app.js renderers
    const stockCount = Number.isInteger(state.stockCount) ? state.stockCount : state.stock.length;
    const melded = Core.computeMeldedPoints(state);
    const dw = Core.handDeadwood(state.hands[actorId] || [], state.rules);
    const pickable = state.phase === 'draw' ? Core.getPickableDiscardIndices(state) : [];
    const vis = Core.buildVisibleState(state, actorId);
    return { stockCount, melded, dw, pickableCount: pickable.length, handCount: vis.myHand.length };
  },

  checkCustomInvariants(state) {
    // Known cards must always be a subset of the player's actual hand
    for (let s = 0; s < state.playerCount; s++) {
      for (const kc of state.knownCards[s]) {
        assert.equal(state.hands[s].includes(kc), true, `knownCards[${s}] has card ${kc} not in hand`);
      }
    }
    // mustUseCard invariant
    if (state.phase === 'draw' || state.phase === 'over') {
      assert.equal(state.mustUseCard, null, `mustUseCard must be null in phase ${state.phase}`);
    } else if (state.mustUseCard !== null) {
      assert.equal(state.hands[state.currentPlayer].includes(state.mustUseCard), true, 'mustUseCard missing from active hand');
    }
    // Bounded ring buffers (#10)
    assert.equal((state.appliedReqIds || []).length <= 128, true, '[#10] appliedReqIds exceeded cap');
    assert.equal((state.recentActions || []).length <= 40, true, '[#10] recentActions exceeded cap');
    // No -0
    for (const sc of state.matchScores) assert.equal(Object.is(sc, -0), false, 'Found -0 in matchScores');
    if (state.phase === 'over' && state.result) {
      const mp = Core.computeMeldedPoints(state);
      for (let s = 0; s < state.playerCount; s++) {
        assert.equal(Object.is(state.result.roundDelta[s], -0), false, 'Found -0 in roundDelta');
        assert.equal(Object.is(state.result.matchScoresAfter[s], -0), false, 'Found -0 in matchScoresAfter');
        assert.equal(state.result.meldedPoints[s], mp[s]);
        assert.equal(state.result.roundDelta[s], mp[s] - state.result.deadwoodPoints[s]);
        assert.equal(state.result.matchScoresAfter[s], state.initialMatchScores[s] + state.result.roundDelta[s]);
      }
      // Verify terminal idempotency (#15)
      const info = lastTerminalReq.get(state.seed);
      if (info) {
        const dup = Core.applyAction(state, { ...info.action, reqId: info.reqId });
        assert.equal(dup.ok, true);
        assert.equal(dup.duplicate, true);
      }
    }
  },

  cleanup(state) {
    lastTerminalReq.delete(state.seed);
  }
};

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 400,
  baseSeed: 42,
  allowedStates: ['draw', 'play', 'over'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 50,
  secretKeys: [
    'holeCards', 'hand', 'hands', 'seed', 'deck', 'wall', 'stock',
    'uraInd', 'rinshan', 'swapSelected', 'initialHands', 'initialStock',
    'appliedReqIds', 'cryptoProof', 'proof', 'proofBundle'
  ],
  label: 'rummy-500'
});
