// Gate 5: Mental Poker 257-bit SRA (52 & 54-card Mode A+B) + P2P Spectator & Tamper Tests
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');

assert.equal(P2P.PEER_PREFIX, 'taione-r50-', 'Channel prefix must be taione-r50-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.ok(P2P.RECONNECT_WINDOW_MS >= 60000 && P2P.RECONNECT_WINDOW_MS <= 120000);

// 1. 4-player standard 52-card Mode A (7x4 hands) + Mode B (initial discard + progressive stock flips)
const t0 = performance.now();
const p4 = MP.runFullProtocol(['p0', 'p1', 'p2', 'p3'], { deckSize: 52, handSize: 7 });
const hands4 = p4.dealHands();
assert.equal(hands4.p0.length, 7);
const allSeen = new Set([...hands4.p0, ...hands4.p1, ...hands4.p2, ...hands4.p3]);
let flips = 0;
while (true) {
  const f = p4.flipNextPublicCard();
  if (!f) break;
  assert.ok(!allSeen.has(f.card));
  allSeen.add(f.card);
  flips++;
}
assert.equal(flips, 24);
assert.equal(allSeen.size, 52);
const proof4 = p4.buildProofBundle();
assert.equal(MP.verifyProofBundle(proof4).ok, true);
const ms4 = Math.round(performance.now() - t0);

// 2. 2-player 54-card Joker variant Mode A (13x2) + Mode B (28 progressive flips)
const p2j = MP.runFullProtocol(['p0', 'p1'], { deckSize: 54, handSize: 13 });
const hands2 = p2j.dealHands();
const seen54 = new Set([...hands2.p0, ...hands2.p1]);
let flips54 = 0;
while (true) {
  const f = p2j.flipNextPublicCard();
  if (!f) break;
  seen54.add(f.card);
  flips54++;
}
assert.equal(flips54, 28);
assert.equal(seen54.size, 54);
assert.equal(MP.verifyProofBundle(p2j.buildProofBundle()).ok, true);

// 3. Adversarial tamper detection (5/5 rejected!)
let rejects = 0;
const badPrime = JSON.parse(JSON.stringify(proof4));
badPrime.primeHex = 'deadbeef';
if (!MP.verifyProofBundle(badPrime).ok) rejects++;

const badShuffle = JSON.parse(JSON.stringify(proof4));
badShuffle.shuffleTranscript[1][0] = badShuffle.shuffleTranscript[1][1];
if (!MP.verifyProofBundle(badShuffle).ok) rejects++;

const badRelock = JSON.parse(JSON.stringify(proof4));
badRelock.relockTranscript[1][0] = badRelock.initialDeck[0];
if (!MP.verifyProofBundle(badRelock).ok) rejects++;

const badKey = JSON.parse(JSON.stringify(proof4));
badKey.participants[0].outerKey.e = '3';
if (!MP.verifyProofBundle(badKey).ok) rejects++;

const badCard = JSON.parse(JSON.stringify(proof4));
badCard.participants[0].cardKeys[0].d = '5';
if (!MP.verifyProofBundle(badCard).ok) rejects++;

assert.equal(rejects, 5);

// 4. Spectator filter MUST block private card keys, hands, and handover bundles
assert.equal(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_hand_private', cards: [1, 2] }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_key_handover', keys: {} }), null);
assert.ok(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'public', slot: 28, d: 'abc' }));
assert.ok(MP.sanitizeForSpectator({ type: 'state_sync', phase: 'play' }));

// 5. Voluntary leave key handover preserves decryption ability
const remKeys = MP.exportRemainingKeys(p4.participants[1], [28, 29]);
assert.equal(Object.keys(remKeys.keys).length, 2);

console.log(`PASS crypto-p2p: 4p-52(7x4+24)=${ms4}ms, 2p-54(13x2+28)=OK, tamper-reject=5/5, spectator-filter=OK, prefix=${P2P.PEER_PREFIX}`);
