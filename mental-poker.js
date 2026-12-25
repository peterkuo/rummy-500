/*
 * Zero-trust Mental Poker (SRA commutative encryption) over a safe prime group Q_p.
 * Pure JS BigInt + CSPRNG (crypto.getRandomValues). Zero external dependencies.
 * Supports BOTH:
 *   Mode A: dealHands()         — one-shot private hand dealing (Big Two, Chinese Poker)
 *   Mode B: flipNextPublicCard() — progressive public stock flipping (Pick Red / Draw)
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  // Verified 257-bit safe prime p = 2q + 1 (both p and q prime, Miller-Rabin verified)
  const PRIME_HEX = '1be04282bd43c7f350430c9fedc696adf1315d97720b144c2bb20f91a35d3aacb';
  const P = BigInt('0x' + PRIME_HEX);
  const PHI = P - 1n; // 2q
  const Q = PHI >> 1n;

  function modPow(base, exp, mod) {
    let result = 1n;
    let b = ((base % mod) + mod) % mod;
    let e = exp;
    while (e > 0n) {
      if (e & 1n) result = (result * b) % mod;
      e >>= 1n;
      b = (b * b) % mod;
    }
    return result;
  }

  function gcd(a, b) {
    let x = a < 0n ? -a : a;
    let y = b < 0n ? -b : b;
    while (y !== 0n) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x;
  }

  function modInv(a, m) {
    let t = 0n, newT = 1n;
    let r = m, newR = ((a % m) + m) % m;
    while (newR !== 0n) {
      const q = r / newR;
      const tmpT = t - q * newT; t = newT; newT = tmpT;
      const tmpR = r - q * newR; r = newR; newR = tmpR;
    }
    if (r !== 1n) throw new Error('Exponent not invertible mod phi');
    return t < 0n ? t + m : t;
  }

  function randomBytes(n) {
    const out = new Uint8Array(n);
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      globalThis.crypto.getRandomValues(out);
      return out;
    }
    throw new Error('CSPRNG unavailable');
  }

  function randomBigIntBelow(maxExclusive, rng) {
    const getBytes = rng || randomBytes;
    const bitLen = maxExclusive.toString(2).length;
    const byteLen = Math.ceil(bitLen / 8);
    const topMask = (1 << (bitLen % 8 || 8)) - 1;
    while (true) {
      const buf = getBytes(byteLen);
      buf[0] &= topMask;
      let val = 0n;
      for (let i = 0; i < buf.length; i++) val = (val << 8n) | BigInt(buf[i]);
      if (val < maxExclusive) return val;
    }
  }

  function hex(n) { return n.toString(16); }
  function fromHex(s) {
    if (typeof s !== 'string' || !/^[0-9a-f]+$/i.test(s)) throw new Error('Invalid hex scalar');
    const v = BigInt('0x' + s);
    if (v <= 0n || v >= P) throw new Error('Scalar out of group range');
    return v;
  }

  // Quadratic residue card encoding: m_c = (c + 2)^2 mod p guarantees m_c in Q_p
  // so Legendre symbol (m_c / p) == +1 for every card, preventing 1-bit parity leakage.
  function encodeCardDeck(deckSize) {
    const n = deckSize || 52;
    const values = [];
    for (let c = 0; c < n; c++) {
      const base = BigInt(c + 2);
      values.push(hex((base * base) % P));
    }
    return values;
  }

  function buildCardLookup(deckSize) {
    const map = new Map();
    const vals = encodeCardDeck(deckSize || 52);
    vals.forEach((h, i) => map.set(h, i));
    return map;
  }

  function generateKeyPair(rng) {
    // Choose odd e in [3, PHI-2] coprime to PHI = 2*Q
    // Since Q is prime, any odd e in [3, Q-1] or [Q+1, PHI-2] except e==Q is coprime to PHI.
    while (true) {
      let e = 3n + randomBigIntBelow(PHI - 4n, rng);
      if ((e & 1n) === 0n) e += 1n;
      if (e >= PHI - 1n) continue;
      if (gcd(e, PHI) === 1n) {
        const d = modInv(e, PHI);
        return { e: hex(e), d: hex(d) };
      }
    }
  }

  function isValidKeyPair(kp) {
    if (!kp || typeof kp.e !== 'string' || typeof kp.d !== 'string') return false;
    try {
      const e = fromHex(kp.e);
      const d = fromHex(kp.d);
      if (e <= 1n || d <= 1n || e >= PHI || d >= PHI) return false;
      if (gcd(e, PHI) !== 1n) return false;
      return (e * d) % PHI === 1n;
    } catch {
      return false;
    }
  }

  function secureShuffle(arr, rng) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Number(randomBigIntBelow(BigInt(i + 1), rng));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function encryptDeck(deckHex, eHex) {
    const e = fromHex(eHex);
    return deckHex.map(h => hex(modPow(fromHex(h), e, P)));
  }

  function decryptDeck(deckHex, dHex) {
    const d = fromHex(dHex);
    return deckHex.map(h => hex(modPow(fromHex(h), d, P)));
  }

  function applySingleCardKey(cardHex, keyHex) {
    return hex(modPow(fromHex(cardHex), fromHex(keyHex), P));
  }

  // Create a participant's local key vault for one round
  function createParticipantState(playerId, deckSize, rng) {
    return {
      playerId,
      deckSize: deckSize || 52,
      outerKey: generateKeyPair(rng),
      cardKeys: [], // per-slot { e, d } after relock
      relocked: false
    };
  }

  // Step 1: Encrypt deck with player's outer key and CSPRNG Fisher-Yates shuffle
  function shuffleAndLock(participant, deckHex, rng) {
    const locked = encryptDeck(deckHex, participant.outerKey.e);
    return secureShuffle(locked, rng);
  }

  // Step 2: Strip outer lock and apply an independent per-slot lock for every card
  function unlockAndRelockEach(participant, deckHex, rng) {
    const stripped = decryptDeck(deckHex, participant.outerKey.d);
    const cardKeys = [];
    const relocked = stripped.map(card => {
      const kp = generateKeyPair(rng);
      cardKeys.push(kp);
      return applySingleCardKey(card, kp.e);
    });
    participant.cardKeys = cardKeys;
    participant.relocked = true;
    return relocked;
  }

  // Create a single-slot decryption key release (never leaks any other slot!)
  function releaseSlotKey(participant, slotIndex) {
    const kp = participant.cardKeys[slotIndex];
    if (!kp) throw new Error('Missing card key for slot ' + slotIndex);
    return { from: participant.playerId, slot: slotIndex, d: kp.d };
  }

  // Decrypt a slot using the full set of peer decrypt keys plus owner's own key
  function unsealSlotCard(relockedDeckHex, slotIndex, dHexList, lookup) {
    let val = fromHex(relockedDeckHex[slotIndex]);
    for (let i = 0; i < dHexList.length; i++) {
      val = modPow(val, fromHex(dHexList[i]), P);
    }
    const resultHex = hex(val);
    const cardId = lookup.get(resultHex);
    if (cardId === undefined) throw new Error('Tampered or invalid card decryption at slot ' + slotIndex);
    return cardId;
  }

  // Mode A/B Unified Session Controller (local/testable & wire-protocol compatible)
  // Generates a full deal + stock layout:
  //   dealHands: { playerId -> [slotIndices...] }
  //   publicStock: [slotIndices...] (flipped progressively via flipNextPublicCard!)
  function createDealingPlan(playerIds, opts) {
    const o = opts || {};
    const deckSize = o.deckSize || 52;
    const handSize = o.handSize != null ? o.handSize : Math.floor(deckSize / playerIds.length);
    const hands = {};
    let cursor = 0;
    for (const pid of playerIds) {
      hands[pid] = [];
      for (let i = 0; i < handSize && cursor < deckSize; i++) {
        hands[pid].push(cursor++);
      }
    }
    const publicStock = [];
    while (cursor < deckSize) publicStock.push(cursor++);
    return { deckSize, playerIds: playerIds.slice(), hands, publicStock, stockCursor: 0 };
  }

  // Export remaining (unrevealed) keys when a player voluntarily leaves so AI can take over cleanly
  function exportRemainingKeys(participant, unrevealedSlots) {
    const keys = {};
    for (const slot of unrevealedSlots) {
      if (participant.cardKeys[slot]) keys[slot] = participant.cardKeys[slot].d;
    }
    return { playerId: participant.playerId, keys };
  }

  function importSeatKeys(participant, bundle) {
    if (!bundle || !bundle.keys) throw new Error('Invalid key handover bundle');
    for (const [slotStr, dHex] of Object.entries(bundle.keys)) {
      const slot = Number(slotStr);
      if (!Number.isInteger(slot) || slot < 0 || slot >= participant.deckSize) {
        throw new Error('Invalid slot in key handover');
      }
      fromHex(dHex); // range check
      participant.cardKeys[slot] = { e: participant.cardKeys[slot]?.e || null, d: dHex };
    }
  }

  // Filter message envelopes so spectators NEVER receive private keys or face-down hands
  function sanitizeForSpectator(msg) {
    if (!msg || typeof msg !== 'object') return null;
    if (msg.type === 'mp_card_key' && msg.scope !== 'public') return null;
    if (msg.type === 'mp_hand_private' || msg.type === 'mp_key_handover') return null;
    return msg;
  }

  // Run an in-process complete protocol round (great for tests, single-player verification, and reference flow)
  function runFullProtocol(playerIds, opts) {
    const o = opts || {};
    const deckSize = o.deckSize || 52;
    const rng = o.rng;
    const lookup = buildCardLookup(deckSize);
    const initialDeck = encodeCardDeck(deckSize);
    const participants = playerIds.map(pid => createParticipantState(pid, deckSize, rng));

    // Phase 1: Commutative shuffle & outer lock
    const shuffleTranscript = [initialDeck];
    let current = initialDeck;
    for (const p of participants) {
      current = shuffleAndLock(p, current, rng);
      shuffleTranscript.push(current);
    }
    const fullyLockedDeck = current;

    // Phase 2: Unlock outer & relock each card individually
    const relockTranscript = [fullyLockedDeck];
    current = fullyLockedDeck;
    for (const p of participants) {
      current = unlockAndRelockEach(p, current, rng);
      relockTranscript.push(current);
    }
    const relockedDeck = current;

    const plan = createDealingPlan(playerIds, { deckSize, handSize: o.handSize });

    // Mode A helper: Deal all private hands (each player sees ONLY their own cards)
    function dealHands() {
      const hands = {};
      for (const owner of participants) {
        const slots = plan.hands[owner.playerId];
        hands[owner.playerId] = slots.map(slot => {
          const allD = participants.map(p => p.cardKeys[slot].d);
          return unsealSlotCard(relockedDeck, slot, allD, lookup);
        });
      }
      return hands;
    }

    // Mode B helper: Flip next public card from stock (all players broadcast that single slot's key)
    const revealedPublic = [];
    function flipNextPublicCard() {
      if (plan.stockCursor >= plan.publicStock.length) return null;
      const slot = plan.publicStock[plan.stockCursor++];
      const tokens = participants.map(p => releaseSlotKey(p, slot));
      const card = unsealSlotCard(relockedDeck, slot, tokens.map(t => t.d), lookup);
      revealedPublic.push({ slot, card, tokens });
      return { slot, card, tokens };
    }

    // Post-round public key reveal proof bundle
    function buildProofBundle() {
      return {
        version: 'SRA-v1',
        primeHex: PRIME_HEX,
        deckSize,
        playerIds: playerIds.slice(),
        initialDeck,
        shuffleTranscript,
        relockTranscript,
        participants: participants.map(p => ({
          playerId: p.playerId,
          outerKey: { e: p.outerKey.e, d: p.outerKey.d },
          cardKeys: p.cardKeys.map(k => ({ e: k.e, d: k.d }))
        }))
      };
    }

    return {
      plan,
      participants,
      relockedDeck,
      revealedPublic,
      dealHands,
      flipNextPublicCard,
      buildProofBundle
    };
  }

  // Independent post-round zero-trust verifier
  function verifyProofBundle(proof) {
    const errors = [];
    const checks = {
      primeMatch: false,
      keysValid: false,
      shufflePermutationPreserved: false,
      relockSetPreserved: false,
      deckCompleteAndUnique: false
    };
    try {
      if (!proof || proof.primeHex !== PRIME_HEX) {
        errors.push('Prime modulus mismatch');
        return { ok: false, checks, errors, deckOrder: [] };
      }
      checks.primeMatch = true;

      const deckSize = proof.deckSize || 52;
      const expectedInitial = encodeCardDeck(deckSize);
      if (!Array.isArray(proof.initialDeck) || proof.initialDeck.length !== deckSize ||
          proof.initialDeck.some((v, i) => v !== expectedInitial[i])) {
        errors.push('Initial deck encoding mismatch');
        return { ok: false, checks, errors, deckOrder: [] };
      }

      const nPlayers = proof.participants.length;
      if (nPlayers < 2) {
        errors.push('Need at least 2 participants');
        return { ok: false, checks, errors, deckOrder: [] };
      }

      // 1. Validate every participant's outer key & per-card keys
      for (const p of proof.participants) {
        if (!isValidKeyPair(p.outerKey)) errors.push('Invalid outer key for ' + p.playerId);
        if (!Array.isArray(p.cardKeys) || p.cardKeys.length !== deckSize) {
          errors.push('Invalid cardKeys length for ' + p.playerId);
        } else {
          for (let s = 0; s < deckSize; s++) {
            if (!isValidKeyPair(p.cardKeys[s])) errors.push('Invalid card key ' + p.playerId + '#' + s);
          }
        }
      }
      if (errors.length) return { ok: false, checks, errors, deckOrder: [] };
      checks.keysValid = true;

      // 2. Verify each shuffle stage is an exact permutation of E_i(prev)
      if (!Array.isArray(proof.shuffleTranscript) || proof.shuffleTranscript.length !== nPlayers + 1) {
        errors.push('Missing shuffle transcript stages');
        return { ok: false, checks, errors, deckOrder: [] };
      }
      for (let i = 0; i < nPlayers; i++) {
        const before = proof.shuffleTranscript[i];
        const after = proof.shuffleTranscript[i + 1];
        if (!Array.isArray(before) || !Array.isArray(after) || before.length !== deckSize || after.length !== deckSize) {
          errors.push('Deck size changed in shuffle stage ' + i);
          break;
        }
        const expectedSet = encryptDeck(before, proof.participants[i].outerKey.e).slice().sort();
        const actualSet = after.slice().sort();
        for (let k = 0; k < deckSize; k++) {
          if (expectedSet[k] !== actualSet[k]) {
            errors.push('Shuffle tampering detected at stage ' + i);
            break;
          }
        }
      }
      if (errors.length) return { ok: false, checks, errors, deckOrder: [] };
      checks.shufflePermutationPreserved = true;

      // 3. Verify relock stage transitions (slot-by-slot outer unlock + per-card lock)
      if (!Array.isArray(proof.relockTranscript) || proof.relockTranscript.length !== nPlayers + 1) {
        errors.push('Missing relock transcript stages');
        return { ok: false, checks, errors, deckOrder: [] };
      }
      if (JSON.stringify(proof.relockTranscript[0]) !== JSON.stringify(proof.shuffleTranscript[nPlayers])) {
        errors.push('Relock input differs from shuffle output');
        return { ok: false, checks, errors, deckOrder: [] };
      }
      for (let i = 0; i < nPlayers; i++) {
        const p = proof.participants[i];
        const before = proof.relockTranscript[i];
        const after = proof.relockTranscript[i + 1];
        const stripped = decryptDeck(before, p.outerKey.d);
        for (let s = 0; s < deckSize; s++) {
          const expected = applySingleCardKey(stripped[s], p.cardKeys[s].e);
          if (after[s] !== expected) {
            errors.push('Relock tampering at player ' + p.playerId + ' slot ' + s);
            break;
          }
        }
      }
      if (errors.length) return { ok: false, checks, errors, deckOrder: [] };
      checks.relockSetPreserved = true;

      // 4. Decrypt full final deck and verify exact bijection with 0..deckSize-1
      const finalRelocked = proof.relockTranscript[nPlayers];
      const lookup = buildCardLookup(deckSize);
      const deckOrder = [];
      const seen = new Set();
      for (let s = 0; s < deckSize; s++) {
        const dList = proof.participants.map(p => p.cardKeys[s].d);
        const card = unsealSlotCard(finalRelocked, s, dList, lookup);
        if (seen.has(card)) {
          errors.push('Duplicate card ' + card + ' at slot ' + s);
          break;
        }
        seen.add(card);
        deckOrder.push(card);
      }
      if (seen.size !== deckSize) errors.push('Incomplete deck after decryption');
      if (errors.length) return { ok: false, checks, errors, deckOrder: [] };
      checks.deckCompleteAndUnique = true;

      return { ok: true, checks, errors: [], deckOrder };
    } catch (err) {
      errors.push(err && err.message ? err.message : String(err));
      return { ok: false, checks, errors, deckOrder: [] };
    }
  }

  const api = {
    PRIME_HEX,
    P,
    PHI,
    Q,
    modPow,
    gcd,
    modInv,
    encodeCardDeck,
    buildCardLookup,
    generateKeyPair,
    isValidKeyPair,
    secureShuffle,
    encryptDeck,
    decryptDeck,
    applySingleCardKey,
    createParticipantState,
    shuffleAndLock,
    unlockAndRelockEach,
    releaseSlotKey,
    unsealSlotCard,
    createDealingPlan,
    exportRemainingKeys,
    importSeatKeys,
    sanitizeForSpectator,
    runFullProtocol,
    verifyProofBundle
  };

  root.MentalPoker = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
