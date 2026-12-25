// Gate 1: Independent Reference Model differential testing (no shared rules code!)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PC = require('../poker-cards.js');
const Core = require('../rummy500-core.js');

// --- Completely independent reference validator ---
function refIsJoker(c) { return c === 52 || c === 53; }
function refSuit(c) { return (c / 13) | 0; }
function refFace(c) { return c % 13; }
function refRankPts(rv, rules) {
  if (rv === 1) return rules.aceLowAsOne ? 1 : 15;
  if (rv === 14) return 15;
  if (rv >= 10) return 10;
  return rules.scoringMode === 'face' ? rv : 5;
}
function refDeadwood(c, rules) {
  if (refIsJoker(c)) return 15;
  const f = refFace(c);
  if (f === 0) return 15;
  if (f >= 9) return 10;
  return rules.scoringMode === 'face' ? f + 1 : 5;
}

function refCheckSet(cards, rules) {
  if (cards.length < 3 || cards.length > 4) return null;
  if (new Set(cards).size !== cards.length) return null;
  const nats = cards.filter(c => !refIsJoker(c));
  const joks = cards.filter(c => refIsJoker(c));
  if (joks.length > 0 && !rules.useJokers) return null;
  if (nats.length === 0 || joks.length > nats.length) return null;
  const face = refFace(nats[0]);
  const suits = new Set();
  for (const c of nats) {
    if (refFace(c) !== face || suits.has(refSuit(c))) return null;
    suits.add(refSuit(c));
  }
  const rv = face === 0 ? 14 : face + 1;
  return { kind: 'set', pts: cards.length * refRankPts(rv, rules) };
}

function refCheckRun(cards, rules) {
  if (cards.length < 3 || cards.length > 13) return null;
  if (new Set(cards).size !== cards.length) return null;
  const nats = cards.filter(c => !refIsJoker(c));
  const joks = cards.filter(c => refIsJoker(c));
  if (joks.length > 0 && !rules.useJokers) return null;
  if (nats.length === 0 || joks.length > nats.length) return null;
  const suit = refSuit(nats[0]);
  if (nats.some(c => refSuit(c) !== suit)) return null;

  const tryMode = (lowAce) => {
    const ranks = nats.map(c => refFace(c) === 0 ? (lowAce ? 1 : 14) : refFace(c) + 1).sort((a, b) => a - b);
    for (let i = 1; i < ranks.length; i++) if (ranks[i] === ranks[i - 1]) return -1;
    const minAllow = rules.aceHighLow ? 1 : 2;
    const maxAllow = lowAce ? 13 : 14;
    const lo = ranks[0], hi = ranks[ranks.length - 1];
    if (lo < minAllow || hi > maxAllow) return -1;
    let gaps = 0;
    for (let i = 1; i < ranks.length; i++) gaps += (ranks[i] - ranks[i - 1] - 1);
    if (gaps > joks.length) return -1;
    const extra = joks.length - gaps;
    let best = -1;
    for (let hiAdd = 0; hiAdd <= Math.min(extra, maxAllow - hi); hiAdd++) {
      const loAdd = extra - hiAdd;
      if (loAdd > Math.min(extra, lo - minAllow)) continue;
      if ((hi + hiAdd) - (lo - loAdd) + 1 > 13) continue;
      let sum = 0;
      for (let rv = lo - loAdd; rv <= hi + hiAdd; rv++) sum += refRankPts(rv, rules);
      if (sum > best) best = sum;
    }
    return best;
  };
  let best = tryMode(false);
  if (rules.aceHighLow && nats.some(c => refFace(c) === 0)) {
    const low = tryMode(true);
    if (low > best) best = low;
  }
  return best >= 0 ? { kind: 'run', pts: best } : null;
}

function refAnalyze(cards, rules) {
  return refCheckSet(cards, rules) || refCheckRun(cards, rules);
}

const p = s => PC.parseCard(s);
const rng = Core.makeRng(20261225);

// 1. Differential meld fuzz across standard, face, aceLowAsOne, aceHighLow, jokers
const ruleCombos = [
  { scoringMode: 'standard', aceLowAsOne: true,  aceHighLow: true,  useJokers: false },
  { scoringMode: 'standard', aceLowAsOne: false, aceHighLow: true,  useJokers: false },
  { scoringMode: 'face',     aceLowAsOne: true,  aceHighLow: false, useJokers: false },
  { scoringMode: 'standard', aceLowAsOne: true,  aceHighLow: true,  useJokers: true  },
  { scoringMode: 'face',     aceLowAsOne: false, aceHighLow: true,  useJokers: true  }
];

let checks = 0;
let validMelds = 0;
for (const rules of ruleCombos) {
  const ds = rules.useJokers ? 54 : 52;
  for (let t = 0; t < 1600; t++) {
    const len = 3 + Math.floor(rng() * 3); // 3..5 cards
    const hand = [];
    const used = new Set();
    while (hand.length < len) {
      const c = Math.floor(rng() * ds);
      if (!used.has(c)) { used.add(c); hand.push(c); }
    }
    const got = Core.analyzeMeld(hand, rules);
    const ref = refAnalyze(hand, rules);
    assert.equal(Boolean(got), Boolean(ref), `Meld mismatch for ${hand.map(PC.cardCode)} under ${JSON.stringify(rules)}`);
    if (got && ref) {
      assert.equal(got.kind, ref.kind);
      assert.equal(got.totalPoints, ref.pts, `Pts mismatch for ${hand.map(PC.cardCode)}: got ${got.totalPoints} ref ${ref.pts}`);
      validMelds++;
    }
    checks++;
  }
}

// 2. Targeted edge cases (wrap ban, A-2-3 low vs Q-K-A high, joker attribution, layoff ownership)
const std = Core.normalizeRules({});
const jok = Core.normalizeRules({ useJokers: true });
const noLow = Core.normalizeRules({ aceHighLow: false });

assert.equal(Core.analyzeMeld([p('SK'), p('SA'), p('S2')], std), null, 'K-A-2 wrap must be rejected');
assert.equal(Core.analyzeMeld([p('SQ'), p('SK'), p('SA'), p('S2')], std), null, 'Q-K-A-2 wrap must be rejected');
assert.equal(Core.analyzeMeld([p('SK'), p('JB'), p('S2')], jok), null, 'K-Joker-2 wrap must be rejected');
assert.equal(Core.analyzeMeld([p('SA'), p('S2'), p('S3')], noLow), null, 'A-2-3 must be rejected when aceHighLow=false');
assert.equal(Core.analyzeMeld([p('SA'), p('S2'), p('S3')], std).totalPoints, 11, 'A-2-3 with aceLowAsOne=true = 1+5+5=11');
assert.equal(Core.analyzeMeld([p('SA'), p('S2'), p('S3')], Core.normalizeRules({ aceLowAsOne: false })).totalPoints, 25, 'A-2-3 with aceLowAsOne=false = 15+5+5=25');
assert.equal(Core.analyzeMeld([p('SQ'), p('SK'), p('SA')], std).totalPoints, 35, 'Q-K-A = 10+10+15=35');
assert.equal(Core.analyzeMeld([p('SQ'), p('SK'), p('JR')], jok).totalPoints, 35, 'Q-K-JR replaces high A = 35');
assert.equal(Core.analyzeMeld([p('JB'), p('JR'), p('H5')], jok), null, '2 jokers + 1 natural must be rejected');
assert.equal(Core.analyzeMeld([p('S2'), p('S3'), p('JB')], jok).totalPoints, 15, '2-3-JB takes high 4 (5+5+5=15)');
assert.equal(Core.analyzeMeld([p('S2'), p('S3'), p('JB')], Core.normalizeRules({ useJokers: true, aceLowAsOne: false })).totalPoints, 25, '2-3-JB with aceLowAsOne=false takes A=15 (25)');
assert.equal(Core.analyzeMeld([p('C9'), p('D9'), p('H9'), p('S9')], Core.normalizeRules({ scoringMode: 'face' })).totalPoints, 36);

// 3. Deep discard pickup + self-deadlock guard + layoff ownership attribution
const s1 = Core.createFromDeal({
  rules: { playerCount: 2, targetScore: 500 },
  currentPlayer: 0,
  phase: 'draw',
  hands: [[p('SQ'), p('SK'), p('H2'), p('H3'), p('H4'), p('C9')], [p('C2'), p('D2'), p('S2'), p('C8')]],
  discardPile: [p('SA'), p('H9')],
  stock: [p('D5'), p('D6')]
});
// Can pick deep index 0 (SA + H9) because SA forms Q-K-A!
const rPick = Core.applyAction(s1, { type: 'pickupDiscard', index: 0 });
assert.equal(rPick.ok, true);
assert.equal(rPick.state.mustUseCard, p('SA'));
// Cannot discard while mustUseCard is pending
assert.equal(Core.applyAction(rPick.state, { type: 'discard', card: p('C9') }).ok, false);
// Meld unrelated H2-H3-H4 first — SA still usable with SQ-SK, so allowed!
const rMeldOther = Core.applyAction(rPick.state, { type: 'meld', cards: [p('H2'), p('H3'), p('H4')] });
assert.equal(rMeldOther.ok, true);
assert.equal(rMeldOther.state.mustUseCard, p('SA'));
// Meld SQ-SK-SA clears mustUseCard
const rMeldMust = Core.applyAction(rMeldOther.state, { type: 'meld', cards: [p('SQ'), p('SK'), p('SA')] });
assert.equal(rMeldMust.ok, true);
assert.equal(rMeldMust.state.mustUseCard, null);

// Self-deadlock prevention: picking C7 to pair with C8-C9, while also holding D7-H7-S7? Try stranding C7:
const sStrand = Core.createFromDeal({
  rules: { playerCount: 2, targetScore: 500 },
  currentPlayer: 0,
  phase: 'play',
  mustUseCard: p('C7'),
  hands: [[p('C7'), p('C8'), p('C9'), p('D8'), p('H8')], [p('S2')]],
  discardPile: [p('S9')],
  stock: [p('D3')]
});
// Melding C8-D8-H8 would strand C7! MUST be blocked!
const rStrand = Core.applyAction(sStrand, { type: 'meld', cards: [p('C8'), p('D8'), p('H8')] });
assert.equal(rStrand.ok, false);
assert.equal(rStrand.error, 'would_strand_must_use');

// Layoff attribution: P0 lays off SJ onto P1's S8-S9-S10 run -> points go to P0, NOT P1!
const sLay = Core.createFromDeal({
  rules: { playerCount: 2, targetScore: 500 },
  currentPlayer: 0,
  phase: 'play',
  hands: [[p('SJ')], [p('C2'), p('D3')]],
  tableMelds: [
    { kind: 'run', suit: 3, minRank: 8, maxRank: 10, creator: 1, entries: [
      { card: p('S8'), owner: 1, rankAs: 8, pts: 5 },
      { card: p('S9'), owner: 1, rankAs: 9, pts: 5 },
      { card: p('S10'), owner: 1, rankAs: 10, pts: 10 }
    ]}
  ],
  discardPile: [p('H5')],
  stock: [p('D4')]
});
const rLay = Core.applyAction(sLay, { type: 'layoff', card: p('SJ'), meldId: 1 });
assert.equal(rLay.ok, true);
assert.equal(rLay.state.phase, 'over');
assert.equal(rLay.state.result.meldedPoints[0], 10, 'Layoff SJ score MUST go to layer-off P0');
assert.equal(rLay.state.result.meldedPoints[1], 20, 'Original owner P1 keeps only their 20 pts');
assert.equal(rLay.state.result.deadwoodPoints[1], 10);
assert.equal(rLay.state.result.roundDelta[1], 10);

// Negative zero check
assert.equal(Object.is(Core.negZero(-0), 0), true);

// 4. Differential full-hand deadwood checks
for (let i = 0; i < 400; i++) {
  const rules = ruleCombos[i % ruleCombos.length];
  const ds = rules.useJokers ? 54 : 52;
  const hand = [];
  for (let j = 0; j < 7; j++) hand.push(Math.floor(rng() * ds));
  const expected = hand.reduce((a, c) => a + refDeadwood(c, rules), 0);
  assert.equal(Core.handDeadwood(hand, rules), expected);
}

console.log(`PASS differential: checks=${checks}, validMelds=${validMelds}, wraps=OK, deepPickup=OK, layoffOwner=OK, antiStrand=OK`);
