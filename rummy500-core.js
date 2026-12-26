/*
 * Rummy 500 (500 Rum) core rules engine, meld/layoff solver, record codec, and 10 puzzles.
 * Zero external dependencies. Standard 52-card IDs 0..51 (+ optional Jokers 52=JB, 53=JR).
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = (typeof module !== 'undefined' && module.exports)
    ? require('./poker-cards.js')
    : root.PokerCards;

  const RECORD_HEADER = 'RUMMY500-RECORD v1';

  const DEFAULT_RULES = {
    playerCount: 4,         // 2 | 3 | 4
    scoringMode: 'standard', // 'standard' (5/10/15) | 'face' (2-9=face, 10-K=10, A=15)
    aceLowAsOne: true,       // A in A-2-3 low run = 1 pt (otherwise 15 pts everywhere)
    targetScore: 500,        // 200 | 300 | 500
    aceHighLow: true,        // true: A-2-3 and Q-K-A valid (never K-A-2); false: Q-K-A only
    useJokers: false,        // false: 52 cards; true: 54 cards (52=JB, 53=JR)
    exhaustRule: 'endRound', // 'endRound' | 'reshuffle'
    mustDiscardLast: false   // false: can go out by melding/laying off last card; true: must discard last
  };

  const RULE_PRESETS = {
    classic500: { playerCount: 4, scoringMode: 'standard', aceLowAsOne: true, targetScore: 500, aceHighLow: true, useJokers: false, exhaustRule: 'endRound', mustDiscardLast: false },
    duel2p:     { playerCount: 2, scoringMode: 'standard', aceLowAsOne: true, targetScore: 500, aceHighLow: true, useJokers: false, exhaustRule: 'endRound', mustDiscardLast: false },
    joker500:   { playerCount: 4, scoringMode: 'standard', aceLowAsOne: true, targetScore: 500, aceHighLow: true, useJokers: true,  exhaustRule: 'endRound', mustDiscardLast: false },
    quick200:   { playerCount: 4, scoringMode: 'face',     aceLowAsOne: true, targetScore: 200, aceHighLow: true, useJokers: false, exhaustRule: 'reshuffle', mustDiscardLast: false }
  };

  function negZero(n) { return n === 0 ? 0 : n; }
  function isJoker(id) { return id === 52 || id === 53; }
  function deckSizeOf(rules) { return rules && rules.useJokers ? 54 : 52; }
  function initialHandSize(playerCount) { return playerCount === 2 ? 13 : 7; }

  function normalizeRules(raw) {
    const r = raw || {};
    const pc = Number(r.playerCount);
    const ts = Number(r.targetScore);
    return {
      playerCount: (pc === 2 || pc === 3 || pc === 4) ? pc : 4,
      scoringMode: r.scoringMode === 'face' ? 'face' : 'standard',
      aceLowAsOne: r.aceLowAsOne === undefined ? true : Boolean(r.aceLowAsOne),
      targetScore: (ts === 200 || ts === 300 || ts === 500) ? ts : 500,
      aceHighLow: r.aceHighLow === undefined ? true : Boolean(r.aceHighLow),
      useJokers: Boolean(r.useJokers),
      exhaustRule: r.exhaustRule === 'reshuffle' ? 'reshuffle' : 'endRound',
      mustDiscardLast: Boolean(r.mustDiscardLast)
    };
  }

  function rulesEqual(a, b) {
    const x = normalizeRules(a), y = normalizeRules(b);
    return x.playerCount === y.playerCount && x.scoringMode === y.scoringMode &&
      x.aceLowAsOne === y.aceLowAsOne && x.targetScore === y.targetScore &&
      x.aceHighLow === y.aceHighLow && x.useJokers === y.useJokers &&
      x.exhaustRule === y.exhaustRule && x.mustDiscardLast === y.mustDiscardLast;
  }

  function rankValuePoints(rankVal, rules) {
    // rankVal: 1 (low A), 2..10, 11(J), 12(Q), 13(K), 14 (high A)
    if (rankVal === 1) return rules && rules.aceLowAsOne ? 1 : 15;
    if (rankVal === 14) return 15;
    if (rankVal >= 10) return 10;
    return rules && rules.scoringMode === 'face' ? rankVal : 5;
  }

  function cardDeadwoodValue(card, rules) {
    if (isJoker(card)) return 15;
    const f = PC.faceOf(card);
    if (f === 0) return 15;
    if (f >= 9) return 10;
    return rules && rules.scoringMode === 'face' ? (f + 1) : 5;
  }

  function handDeadwood(hand, rules) {
    let sum = 0;
    for (let i = 0; i < hand.length; i++) sum += cardDeadwoodValue(hand[i], rules);
    return sum;
  }

  function makeRng(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(size, rng) {
    const arr = new Array(size);
    for (let i = 0; i < size; i++) arr[i] = i;
    for (let i = size - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    return arr;
  }

  function sortCardsByRank(cards) {
    return cards.slice().sort((a, b) => {
      const ja = isJoker(a), jb = isJoker(b);
      if (ja !== jb) return ja ? 1 : -1;
      if (ja && jb) return a - b;
      const fa = PC.faceOf(a), fb = PC.faceOf(b);
      if (fa !== fb) return fa - fb;
      return PC.suitOf(a) - PC.suitOf(b);
    });
  }

  function sortCardsBySuit(cards) {
    return cards.slice().sort((a, b) => {
      const ja = isJoker(a), jb = isJoker(b);
      if (ja !== jb) return ja ? 1 : -1;
      if (ja && jb) return a - b;
      const sa = PC.suitOf(a), sb = PC.suitOf(b);
      if (sa !== sb) return sa - sb;
      return PC.faceOf(a) - PC.faceOf(b);
    });
  }

  // Evaluate a candidate Set (3-4 cards of the same face, distinct suits, jokers <= naturals)
  function checkSet(cards, rules) {
    if (cards.length < 3 || cards.length > 4) return null;
    const naturals = [];
    const jokers = [];
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      if (isJoker(c)) {
        if (!rules.useJokers) return null;
        jokers.push(c);
      } else {
        naturals.push(c);
      }
    }
    if (naturals.length === 0 || jokers.length > naturals.length) return null;
    const face = PC.faceOf(naturals[0]);
    const usedSuits = new Set();
    for (let i = 0; i < naturals.length; i++) {
      if (PC.faceOf(naturals[i]) !== face) return null;
      const st = PC.suitOf(naturals[i]);
      if (usedSuits.has(st)) return null;
      usedSuits.add(st);
    }
    const rankAs = face === 0 ? 14 : (face + 1);
    const ptsEach = rankValuePoints(rankAs, rules);
    const entries = naturals.map(c => ({ card: c, rankAs, pts: ptsEach }));
    for (let i = 0; i < jokers.length; i++) {
      entries.push({ card: jokers[i], rankAs, pts: ptsEach });
    }
    return {
      kind: 'set',
      setFace: face,
      suit: -1,
      minRank: rankAs,
      maxRank: rankAs,
      entries,
      totalPoints: entries.length * ptsEach
    };
  }

  // Helper to construct a Run assignment given naturals mapped to ranks (1..14)
  function buildRunOption(naturalsWithRank, jokers, suit, minAllowed, maxAllowed, rules) {
    naturalsWithRank.sort((a, b) => a.rank - b.rank);
    // Reject duplicate ranks
    for (let i = 1; i < naturalsWithRank.length; i++) {
      if (naturalsWithRank[i].rank === naturalsWithRank[i - 1].rank) return null;
    }
    const lo = naturalsWithRank[0].rank;
    const hi = naturalsWithRank[naturalsWithRank.length - 1].rank;
    if (lo < minAllowed || hi > maxAllowed) return null;

    const gaps = [];
    for (let i = 1; i < naturalsWithRank.length; i++) {
      for (let r = naturalsWithRank[i - 1].rank + 1; r < naturalsWithRank[i].rank; r++) {
        gaps.push(r);
      }
    }
    if (gaps.length > jokers.length) return null;

    const extra = jokers.length - gaps.length;
    const totalLen = naturalsWithRank.length + jokers.length;
    if (totalLen < 3 || totalLen > 13) return null;

    // Decide how to distribute extra jokers (high end vs low end) to maximize points
    let best = null;
    const maxHighAdd = Math.min(extra, maxAllowed - hi);
    const maxLowAdd = Math.min(extra, lo - minAllowed);
    for (let highAdd = 0; highAdd <= maxHighAdd; highAdd++) {
      const lowAdd = extra - highAdd;
      if (lowAdd > maxLowAdd) continue;
      // Never wrap A-2-..-K-A (length 14)
      if ((hi + highAdd) - (lo - lowAdd) + 1 > 13) continue;
      const slots = [];
      let jIdx = 0;
      for (let r = lo - lowAdd; r < lo; r++) slots.push({ card: jokers[jIdx++], rankAs: r });
      for (let i = 0; i < naturalsWithRank.length; i++) {
        slots.push({ card: naturalsWithRank[i].card, rankAs: naturalsWithRank[i].rank });
        if (i + 1 < naturalsWithRank.length) {
          for (let r = naturalsWithRank[i].rank + 1; r < naturalsWithRank[i + 1].rank; r++) {
            slots.push({ card: jokers[jIdx++], rankAs: r });
          }
        }
      }
      for (let r = hi + 1; r <= hi + highAdd; r++) slots.push({ card: jokers[jIdx++], rankAs: r });

      let sum = 0;
      const entries = slots.map(s => {
        const pts = rankValuePoints(s.rankAs, rules);
        sum += pts;
        return { card: s.card, rankAs: s.rankAs, pts };
      });
      if (!best || sum > best.totalPoints) {
        best = {
          kind: 'run',
          setFace: -1,
          suit,
          minRank: lo - lowAdd,
          maxRank: hi + highAdd,
          entries,
          totalPoints: sum
        };
      }
    }
    return best;
  }

  // Evaluate a candidate Run (same suit, >=3 consecutive ranks, NO K-A-2 wrap!)
  function checkRun(cards, rules) {
    if (cards.length < 3 || cards.length > 13) return null;
    const naturals = [];
    const jokers = [];
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      if (isJoker(c)) {
        if (!rules.useJokers) return null;
        jokers.push(c);
      } else {
        naturals.push(c);
      }
    }
    if (naturals.length === 0 || jokers.length > naturals.length) return null;
    const suit = PC.suitOf(naturals[0]);
    for (let i = 1; i < naturals.length; i++) {
      if (PC.suitOf(naturals[i]) !== suit) return null;
    }
    const minAllowed = rules.aceHighLow ? 1 : 2;
    const hasAce = naturals.some(c => PC.faceOf(c) === 0);
    // Reject duplicate natural cards
    const seen = new Set(naturals);
    if (seen.size !== naturals.length) return null;

    let best = null;
    // Try A high (14)
    const highList = naturals.map(c => ({ card: c, rank: PC.faceOf(c) === 0 ? 14 : (PC.faceOf(c) + 1) }));
    const optHigh = buildRunOption(highList, jokers, suit, minAllowed, 14, rules);
    if (optHigh) best = optHigh;

    // Try A low (1) when aceHighLow is enabled
    if (rules.aceHighLow && hasAce) {
      const lowList = naturals.map(c => ({ card: c, rank: PC.faceOf(c) === 0 ? 1 : (PC.faceOf(c) + 1) }));
      const optLow = buildRunOption(lowList, jokers, suit, 1, 13, rules);
      if (optLow && (!best || optLow.totalPoints > best.totalPoints)) {
        best = optLow;
      }
    }
    return best;
  }

  // Analyze whether cards form a valid Set or Run (returns best option or null)
  function analyzeMeld(cards, rules) {
    if (!Array.isArray(cards) || cards.length < 3) return null;
    const uniq = new Set(cards);
    if (uniq.size !== cards.length) return null;
    const r = normalizeRules(rules);
    const maxId = deckSizeOf(r) - 1;
    for (let i = 0; i < cards.length; i++) {
      if (!Number.isInteger(cards[i]) || cards[i] < 0 || cards[i] > maxId) return null;
    }
    const asSet = checkSet(cards, r);
    if (asSet) return asSet;
    return checkRun(cards, r);
  }

  // Check if a card can be laid off onto an existing table meld
  // Returns array of legal layoff options: [{ end: 'set'|'low'|'high', rankAs, pts }]
  function getLayoffOptions(card, meld, rules) {
    const r = normalizeRules(rules);
    if (!meld || !Array.isArray(meld.entries)) return [];
    const maxId = deckSizeOf(r) - 1;
    if (!Number.isInteger(card) || card < 0 || card > maxId) return [];
    if (meld.entries.some(e => e.card === card)) return [];

    const out = [];
    if (meld.kind === 'set') {
      if (meld.entries.length >= 4) return [];
      const rankAs = meld.setFace === 0 ? 14 : (meld.setFace + 1);
      const pts = rankValuePoints(rankAs, r);
      if (isJoker(card)) {
        if (!r.useJokers) return [];
        const natCount = meld.entries.filter(e => !isJoker(e.card)).length;
        const jokCount = meld.entries.length - natCount;
        if (jokCount + 1 <= natCount) out.push({ end: 'set', rankAs, pts });
        return out;
      }
      if (PC.faceOf(card) !== meld.setFace) return [];
      const st = PC.suitOf(card);
      const usedSuits = new Set(meld.entries.filter(e => !isJoker(e.card)).map(e => PC.suitOf(e.card)));
      if (usedSuits.has(st)) return [];
      out.push({ end: 'set', rankAs, pts });
      return out;
    }

    // Run layoff
    if (meld.entries.length >= 13) return [];
    const minAllowed = r.aceHighLow ? 1 : 2;
    if (isJoker(card)) {
      if (!r.useJokers) return [];
      const natCount = meld.entries.filter(e => !isJoker(e.card)).length;
      const jokCount = meld.entries.length - natCount;
      if (jokCount + 1 > natCount) return [];
      if (meld.maxRank < 14 && (meld.maxRank + 1) - meld.minRank + 1 <= 13) {
        out.push({ end: 'high', rankAs: meld.maxRank + 1, pts: rankValuePoints(meld.maxRank + 1, r) });
      }
      if (meld.minRank > minAllowed && meld.maxRank - (meld.minRank - 1) + 1 <= 13) {
        out.push({ end: 'low', rankAs: meld.minRank - 1, pts: rankValuePoints(meld.minRank - 1, r) });
      }
      return out;
    }

    if (PC.suitOf(card) !== meld.suit) return [];
    const f = PC.faceOf(card);
    // Natural card rank candidates: A can be 1 (low) or 14 (high)
    const rankCandidates = f === 0 ? (r.aceHighLow ? [14, 1] : [14]) : [f + 1];
    for (const rv of rankCandidates) {
      if (rv === meld.maxRank + 1 && rv <= 14 && rv - meld.minRank + 1 <= 13) {
        out.push({ end: 'high', rankAs: rv, pts: rankValuePoints(rv, r) });
      }
      if (rv === meld.minRank - 1 && rv >= minAllowed && meld.maxRank - rv + 1 <= 13) {
        out.push({ end: 'low', rankAs: rv, pts: rankValuePoints(rv, r) });
      }
    }
    return out;
  }

  // Find all legal 3-card minimal melds containing targetCard from hand (fast check)
  function findMinimalMeldsWithCard(hand, targetCard, rules) {
    const r = normalizeRules(rules);
    if (!hand.includes(targetCard)) return [];
    const others = hand.filter(c => c !== targetCard);
    const results = [];
    const seenKeys = new Set();

    function addIfValid(cards) {
      const info = analyzeMeld(cards, r);
      if (!info) return;
      const key = cards.slice().sort((a, b) => a - b).join(',');
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        results.push({ cards: cards.slice().sort((a, b) => a - b), info });
      }
    }

    // 1. Check Sets containing targetCard
    if (!isJoker(targetCard)) {
      const f = PC.faceOf(targetCard);
      const candidates = others.filter(c => isJoker(c) || PC.faceOf(c) === f);
      for (let i = 0; i < candidates.length; i++) {
        for (let j = i + 1; j < candidates.length; j++) {
          addIfValid([targetCard, candidates[i], candidates[j]]);
        }
      }
    } else {
      // Joker can pair with two naturals of same face
      const byFace = new Map();
      for (const c of others) {
        if (isJoker(c)) continue;
        const f = PC.faceOf(c);
        if (!byFace.has(f)) byFace.set(f, []);
        byFace.get(f).push(c);
      }
      for (const group of byFace.values()) {
        for (let i = 0; i < group.length; i++) {
          for (let j = i + 1; j < group.length; j++) {
            addIfValid([targetCard, group[i], group[j]]);
          }
        }
      }
    }

    // 2. Check Runs containing targetCard
    const suitsToCheck = isJoker(targetCard) ? [0, 1, 2, 3] : [PC.suitOf(targetCard)];
    for (const s of suitsToCheck) {
      const pool = others.filter(c => isJoker(c) || PC.suitOf(c) === s);
      if (pool.length < 2) continue;
      // Only consider pairs whose rank distance is small enough to form a 3-card run with targetCard
      for (let i = 0; i < pool.length; i++) {
        const ci = pool[i];
        if (!isJoker(targetCard) && !isJoker(ci)) {
          const distOk = rankDist(targetCard, ci, r.aceHighLow) <= 2;
          if (!distOk) continue;
        }
        for (let j = i + 1; j < pool.length; j++) {
          const cj = pool[j];
          if (!isJoker(targetCard) && !isJoker(ci) && !isJoker(cj)) {
            if (rankDist(ci, cj, r.aceHighLow) > 2 || rankDist(targetCard, cj, r.aceHighLow) > 2) continue;
          }
          addIfValid([targetCard, ci, cj]);
        }
      }
    }
    return results;
  }

  function rankDist(a, b, aceHighLow) {
    const fa = PC.faceOf(a), fb = PC.faceOf(b);
    const ra = fa === 0 ? (aceHighLow ? [1, 14] : [14]) : [fa + 1];
    const rb = fb === 0 ? (aceHighLow ? [1, 14] : [14]) : [fb + 1];
    let minD = 99;
    for (const x of ra) for (const y of rb) {
      const d = Math.abs(x - y);
      if (d < minD) minD = d;
    }
    return minD;
  }

  // Strictly check whether targetCard can be immediately used in a new meld or layoff
  // If requireLeaveOne is true (mustDiscardLast variant), ensure at least 1 card remains to discard.
  function canUseCardImmediately(hand, tableMelds, targetCard, rules, requireLeaveOne) {
    const r = normalizeRules(rules);
    if (!hand.includes(targetCard)) return false;
    const minRem = requireLeaveOne ? 1 : 0;

    // 1. Layoff onto existing table meld
    if (hand.length - 1 >= minRem) {
      for (let i = 0; i < tableMelds.length; i++) {
        if (getLayoffOptions(targetCard, tableMelds[i], r).length > 0) return true;
      }
    }
    // 2. New 3-card meld containing targetCard
    if (hand.length - 3 >= minRem) {
      if (findMinimalMeldsWithCard(hand, targetCard, r).length > 0) return true;
    }
    return false;
  }

  // Determine which discard pile indices are legally pickable right now
  function getPickableDiscardIndices(state) {
    if (!state || state.phase !== 'draw') return [];
    const seat = state.currentPlayer;
    const baseHand = state.hands[seat];
    const out = [];
    for (let i = 0; i < state.discardPile.length; i++) {
      const targetCard = state.discardPile[i];
      const picked = state.discardPile.slice(i);
      const nextHand = baseHand.concat(picked);
      if (canUseCardImmediately(nextHand, state.tableMelds, targetCard, state.rules, state.rules.mustDiscardLast)) {
        out.push(i);
      }
    }
    return out;
  }

  // Check if a layoff exists for any card in hand (helper)
  function getAllLayoffs(hand, tableMelds, rules) {
    const out = [];
    for (let h = 0; h < hand.length; h++) {
      const card = hand[h];
      for (let m = 0; m < tableMelds.length; m++) {
        const opts = getLayoffOptions(card, tableMelds[m], rules);
        for (let k = 0; k < opts.length; k++) {
          out.push({ card, meldId: tableMelds[m].id, meldIndex: m, end: opts[k].end, rankAs: opts[k].rankAs, pts: opts[k].pts });
        }
      }
    }
    return out;
  }

  // Find all legal distinct melds available in hand (up to length 5 for combo solver performance)
  function findAllCandidateMelds(hand, rules, maxLen) {
    const r = normalizeRules(rules);
    const limit = maxLen || 5;
    const out = [];
    const seen = new Set();
    const sorted = hand.slice().sort((a, b) => a - b);
    const jokers = sorted.filter(c => isJoker(c));
    const naturals = sorted.filter(c => !isJoker(c));

    function pushIf(cards) {
      const key = cards.slice().sort((a, b) => a - b).join(',');
      if (seen.has(key)) return;
      const info = analyzeMeld(cards, r);
      if (info) {
        seen.add(key);
        out.push({ cards: cards.slice().sort((a, b) => a - b), info });
      }
    }

    // Sets grouped by face
    const byFace = new Map();
    for (const c of naturals) {
      const f = PC.faceOf(c);
      if (!byFace.has(f)) byFace.set(f, []);
      byFace.get(f).push(c);
    }
    for (const g of byFace.values()) {
      const pool = g.concat(jokers);
      if (pool.length < 3) continue;
      // 3-card subsets
      for (let i = 0; i < pool.length; i++) {
        for (let j = i + 1; j < pool.length; j++) {
          for (let k = j + 1; k < pool.length; k++) {
            pushIf([pool[i], pool[j], pool[k]]);
          }
        }
      }
      // 4-card subsets
      if (pool.length >= 4 && limit >= 4) {
        for (let i = 0; i < pool.length; i++) {
          for (let j = i + 1; j < pool.length; j++) {
            for (let k = j + 1; k < pool.length; k++) {
              for (let l = k + 1; l < pool.length; l++) {
                pushIf([pool[i], pool[j], pool[k], pool[l]]);
              }
            }
          }
        }
      }
    }

    // Runs grouped by suit
    const bySuit = [[], [], [], []];
    for (const c of naturals) bySuit[PC.suitOf(c)].push(c);
    for (let s = 0; s < 4; s++) {
      const suitCards = bySuit[s];
      if (suitCards.length === 0) continue;
      const modes = r.aceHighLow ? [true, false] : [false];
      for (const useLow of modes) {
        const mapped = suitCards.map(c => ({
          card: c,
          rank: (PC.faceOf(c) === 0) ? (useLow ? 1 : 14) : (PC.faceOf(c) + 1)
        })).sort((a, b) => a.rank - b.rank);
        const n = mapped.length;
        // Generate contiguous windows using 0..jokers.length jokers
        for (let i = 0; i < n; i++) {
          let gaps = 0;
          const seq = [mapped[i].card];
          for (let j = i + 1; j < n; j++) {
            const diff = mapped[j].rank - mapped[j - 1].rank;
            if (diff === 0) continue;
            gaps += (diff - 1);
            if (gaps > jokers.length) break;
            seq.push(mapped[j].card);
            const needed = seq.length + gaps;
            if (needed > limit || needed > 13) break;
            // Exact gap fill
            if (needed >= 3 && gaps <= jokers.length) {
              if (gaps === 0) pushIf(seq);
              else if (gaps === 1) {
                for (const jk of jokers) pushIf(seq.concat([jk]));
              } else if (gaps === 2 && jokers.length >= 2) {
                pushIf(seq.concat([jokers[0], jokers[1]]));
              }
            }
            // Extra 1 joker extension (only if hand has spare jokers and len < limit)
            if (seq.length >= 2 && gaps + 1 <= jokers.length && needed + 1 <= limit && needed + 1 >= 3 && needed + 1 <= 13) {
              const unused = jokers.slice(0, gaps + 1);
              pushIf(seq.concat(unused));
            }
          }
          // Pair + 1 joker for single natural card edge? Skip (jokers > naturals rejected)
          // Two naturals with gap 0 or 1 + 1 joker
          if (jokers.length >= 1 && i + 1 < n) {
            const diff = mapped[i + 1].rank - mapped[i].rank;
            if (diff === 1 || diff === 2) {
              for (const jk of jokers) pushIf([mapped[i].card, mapped[i + 1].card, jk]);
            }
          }
        }
      }
    }
    return out;
  }

  // Greedy-enhanced backtracking solver returning best disjoint melds for a hand
  // Maximizes (totalMeldPoints + deadwoodReduction); tie-break by fewer remaining cards
  function solveBestMelds(hand, rules, opts) {
    const r = normalizeRules(rules);
    const mustInclude = opts && opts.mustInclude != null ? opts.mustInclude : null;
    const candidates = findAllCandidateMelds(hand, r, 5);
    if (candidates.length === 0) {
      return { melds: [], totalPoints: 0, remaining: hand.slice(), deadwood: handDeadwood(hand, r) };
    }
    // Score each candidate by points + deadwood saved
    candidates.forEach(m => {
      let dwSaved = 0;
      for (const c of m.cards) dwSaved += cardDeadwoodValue(c, r);
      m.value = m.info.totalPoints + dwSaved;
    });
    candidates.sort((a, b) => b.value - a.value || b.cards.length - a.cards.length);
    // Cap candidates slightly for huge deep-pickup hands to stay snappy (< 3ms)
    const pool = candidates.length > 48 ? candidates.slice(0, 48) : candidates;
    // Always keep candidates containing mustInclude if capped
    if (mustInclude !== null && candidates.length > 48) {
      const hasMust = pool.some(m => m.cards.includes(mustInclude));
      if (!hasMust) {
        const extra = candidates.filter(m => m.cards.includes(mustInclude)).slice(0, 12);
        for (const e of extra) pool.push(e);
      }
    }

    let bestScore = -1;
    let bestCombo = [];
    let nodes = 0;
    const maxNodes = (opts && opts.maxNodes) || 400;

    function dfs(idx, usedMaskSet, curCombo, curVal, hasMust) {
      if (++nodes > maxNodes) return;
      if (mustInclude === null || hasMust) {
        if (curVal > bestScore) {
          bestScore = curVal;
          bestCombo = curCombo.slice();
        }
      }
      if (idx >= pool.length) return;
      for (let i = idx; i < pool.length; i++) {
        const m = pool[i];
        let clash = false;
        for (let k = 0; k < m.cards.length; k++) {
          if (usedMaskSet.has(m.cards[k])) { clash = true; break; }
        }
        if (clash) continue;
        // Optimistic upper bound pruning
        if (nodes > 80 && curVal + m.value * 2 < bestScore && (mustInclude === null || hasMust)) continue;
        for (let k = 0; k < m.cards.length; k++) usedMaskSet.add(m.cards[k]);
        curCombo.push(m);
        dfs(i + 1, usedMaskSet, curCombo, curVal + m.value, hasMust || (mustInclude !== null && m.cards.includes(mustInclude)));
        curCombo.pop();
        for (let k = 0; k < m.cards.length; k++) usedMaskSet.delete(m.cards[k]);
      }
    }

    dfs(0, new Set(), [], 0, false);

    const used = new Set();
    let totalPoints = 0;
    for (const m of bestCombo) {
      totalPoints += m.info.totalPoints;
      for (const c of m.cards) used.add(c);
    }
    const remaining = hand.filter(c => !used.has(c));
    return {
      melds: bestCombo,
      totalPoints,
      remaining,
      deadwood: handDeadwood(remaining, r)
    };
  }

  // Deep manual state clone (never JSON.parse(JSON.stringify))
  function cloneState(s) {
    return {
      rules: Object.assign({}, s.rules),
      playerCount: s.playerCount,
      dealer: s.dealer,
      currentPlayer: s.currentPlayer,
      phase: s.phase, // 'draw' | 'play' | 'over'
      roundNumber: s.roundNumber,
      turnNumber: s.turnNumber,
      seq: s.seq || 0,
      controllerEpoch: s.controllerEpoch || 0,
      appliedReqIds: Array.isArray(s.appliedReqIds) ? s.appliedReqIds.slice() : [],
      seed: s.seed,
      shuffleSeq: s.shuffleSeq || 0,
      hands: s.hands.map(h => h.slice()),
      stock: s.stock.slice(),
      discardPile: s.discardPile.slice(),
      tableMelds: s.tableMelds.map(m => ({
        id: m.id,
        kind: m.kind,
        setFace: m.setFace,
        suit: m.suit,
        minRank: m.minRank,
        maxRank: m.maxRank,
        creator: m.creator,
        entries: m.entries.map(e => ({ card: e.card, owner: e.owner, rankAs: e.rankAs, pts: e.pts, seq: e.seq }))
      })),
      nextMeldId: s.nextMeldId,
      nextEntrySeq: s.nextEntrySeq,
      mustUseCard: s.mustUseCard,
      pickedCountThisTurn: s.pickedCountThisTurn || 0,
      knownCards: s.knownCards.map(k => k.slice()),
      matchScores: s.matchScores.slice(),
      initialMatchScores: s.initialMatchScores.slice(),
      initialHands: s.initialHands.map(h => h.slice()),
      initialStock: s.initialStock.slice(),
      initialDiscard: s.initialDiscard.slice(),
      moves: s.moves.map(mv => {
        const copy = Object.assign({}, mv);
        if (Array.isArray(mv.cards)) copy.cards = mv.cards.slice();
        return copy;
      }),
      recentActions: s.recentActions ? s.recentActions.map(a => Object.assign({}, a)) : [],
      goOutSeat: s.goOutSeat,
      endReason: s.endReason,
      result: s.result ? {
        endReason: s.result.endReason,
        goOutSeat: s.result.goOutSeat,
        meldedPoints: s.result.meldedPoints.slice(),
        deadwoodPoints: s.result.deadwoodPoints.slice(),
        roundDelta: s.result.roundDelta.slice(),
        matchScoresAfter: s.result.matchScoresAfter.slice(),
        matchWinner: s.result.matchWinner,
        matchWinners: s.result.matchWinners ? s.result.matchWinners.slice() : []
      } : null,
      puzzleId: s.puzzleId || null,
      cryptoVerified: s.cryptoVerified || false
    };
  }

  function removeCardFromArr(arr, card) {
    const idx = arr.indexOf(card);
    if (idx !== -1) arr.splice(idx, 1);
  }

  // Create initial game state for a new round
  function createInitialState(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules || DEFAULT_RULES);
    const n = rules.playerCount;
    const dealer = Number.isInteger(o.dealer) ? ((o.dealer % n) + n) % n : 0;
    const seed = Number.isInteger(o.seed) ? (o.seed >>> 0) : ((Date.now() ^ (Math.random() * 0xffffffff)) >>> 0);
    const rng = makeRng(seed);
    const handSize = initialHandSize(n);
    const deck = Array.isArray(o.presetDeck) ? o.presetDeck.slice() : shuffleDeck(deckSizeOf(rules), rng);

    const hands = [];
    let cursor = 0;
    for (let s = 0; s < n; s++) {
      hands.push(sortCardsBySuit(deck.slice(cursor, cursor + handSize)));
      cursor += handSize;
    }
    const discardPile = [deck[cursor++]];
    const stock = deck.slice(cursor);
    const matchScores = Array.isArray(o.matchScores) && o.matchScores.length === n
      ? o.matchScores.map(x => negZero(Number(x) || 0))
      : new Array(n).fill(0);

    return {
      rules,
      playerCount: n,
      dealer,
      currentPlayer: (dealer + 1) % n,
      phase: 'draw',
      roundNumber: o.roundNumber || 1,
      turnNumber: 1,
      seq: 0,
      controllerEpoch: 0,
      appliedReqIds: [],
      seed,
      shuffleSeq: 0,
      hands,
      stock,
      discardPile,
      tableMelds: [],
      nextMeldId: 1,
      nextEntrySeq: 1,
      mustUseCard: null,
      pickedCountThisTurn: 0,
      knownCards: Array.from({ length: n }, () => []),
      matchScores: matchScores.slice(),
      initialMatchScores: matchScores.slice(),
      initialHands: hands.map(h => h.slice()),
      initialStock: stock.slice(),
      initialDiscard: discardPile.slice(),
      moves: [],
      recentActions: [],
      goOutSeat: -1,
      endReason: null,
      result: null,
      puzzleId: o.puzzleId || null,
      cryptoVerified: Boolean(o.cryptoVerified)
    };
  }

  // Create state from a fixed puzzle / custom deal
  function createFromDeal(deal) {
    const rules = normalizeRules(deal.rules || DEFAULT_RULES);
    const n = rules.playerCount;
    const matchScores = Array.isArray(deal.matchScores) && deal.matchScores.length === n
      ? deal.matchScores.map(x => negZero(Number(x) || 0))
      : new Array(n).fill(0);
    const tableMelds = (deal.tableMelds || []).map((m, idx) => {
      const id = m.id || (idx + 1);
      return {
        id,
        kind: m.kind,
        setFace: m.setFace != null ? m.setFace : -1,
        suit: m.suit != null ? m.suit : -1,
        minRank: m.minRank,
        maxRank: m.maxRank,
        creator: m.creator != null ? m.creator : 0,
        entries: m.entries.map((e, eIdx) => ({
          card: e.card,
          owner: e.owner != null ? e.owner : (m.creator || 0),
          rankAs: e.rankAs,
          pts: e.pts != null ? e.pts : rankValuePoints(e.rankAs, rules),
          seq: e.seq || (idx * 20 + eIdx + 1)
        }))
      };
    });
    const hands = deal.hands.map(h => h.slice());
    const stock = (deal.stock || []).slice();
    const discardPile = (deal.discardPile || []).slice();
    const knownCards = Array.isArray(deal.knownCards)
      ? deal.knownCards.map(k => k.slice())
      : Array.from({ length: n }, () => []);
    let maxMeldId = 0, maxSeq = 0;
    for (const m of tableMelds) {
      if (m.id > maxMeldId) maxMeldId = m.id;
      for (const e of m.entries) if (e.seq > maxSeq) maxSeq = e.seq;
    }
    return {
      rules,
      playerCount: n,
      dealer: deal.dealer != null ? deal.dealer : 0,
      currentPlayer: deal.currentPlayer != null ? deal.currentPlayer : 0,
      phase: deal.phase || 'draw',
      roundNumber: deal.roundNumber || 1,
      turnNumber: deal.turnNumber || 1,
      seq: 0,
      controllerEpoch: 0,
      appliedReqIds: [],
      seed: deal.seed || 1,
      shuffleSeq: 0,
      hands,
      stock,
      discardPile,
      tableMelds,
      nextMeldId: maxMeldId + 1,
      nextEntrySeq: maxSeq + 1,
      mustUseCard: deal.mustUseCard != null ? deal.mustUseCard : null,
      pickedCountThisTurn: 0,
      knownCards,
      matchScores: matchScores.slice(),
      initialMatchScores: matchScores.slice(),
      initialHands: hands.map(h => h.slice()),
      initialStock: stock.slice(),
      initialDiscard: discardPile.slice(),
      moves: [],
      recentActions: [],
      goOutSeat: -1,
      endReason: null,
      result: null,
      puzzleId: deal.puzzleId || null,
      cryptoVerified: false
    };
  }

  // Compute current melded points per player directly from entry.owner (layoff attribution!)
  function computeMeldedPoints(state) {
    const pts = new Array(state.playerCount).fill(0);
    for (let i = 0; i < state.tableMelds.length; i++) {
      const m = state.tableMelds[i];
      for (let j = 0; j < m.entries.length; j++) {
        const e = m.entries[j];
        pts[e.owner] += e.pts;
      }
    }
    return pts.map(negZero);
  }

  function finalizeRound(state, reason, goOutSeat) {
    state.phase = 'over';
    state.mustUseCard = null;
    state.endReason = reason;
    state.goOutSeat = goOutSeat;
    const meldedPoints = computeMeldedPoints(state);
    const deadwoodPoints = state.hands.map(h => negZero(handDeadwood(h, state.rules)));
    const roundDelta = [];
    const matchScoresAfter = [];
    for (let s = 0; s < state.playerCount; s++) {
      const d = negZero(meldedPoints[s] - deadwoodPoints[s]);
      roundDelta.push(d);
      matchScoresAfter.push(negZero(state.matchScores[s] + d));
    }
    state.matchScores = matchScoresAfter.slice();
    let matchWinner = -1;
    const matchWinners = [];
    let reached = false;
    let best = -Infinity;
    for (let s = 0; s < state.playerCount; s++) {
      if (matchScoresAfter[s] >= state.rules.targetScore) reached = true;
      if (matchScoresAfter[s] > best) best = matchScoresAfter[s];
    }
    if (reached) {
      let bestDelta = -Infinity;
      for (let s = 0; s < state.playerCount; s++) {
        if (matchScoresAfter[s] === best) {
          if (roundDelta[s] > bestDelta) bestDelta = roundDelta[s];
        }
      }
      for (let s = 0; s < state.playerCount; s++) {
        if (matchScoresAfter[s] === best && roundDelta[s] === bestDelta) {
          matchWinners.push(s);
        }
      }
      matchWinner = matchWinners.length === 1 ? matchWinners[0] : -1;
    }
    state.result = {
      endReason: reason,
      goOutSeat,
      meldedPoints,
      deadwoodPoints,
      roundDelta,
      matchScoresAfter,
      matchWinner,
      matchWinners
    };
  }

  function reshuffleDiscardIntoStock(state) {
    if (state.discardPile.length <= 1) return false;
    const top = state.discardPile.pop();
    const toShuffle = state.discardPile.slice();
    state.shuffleSeq = (state.shuffleSeq || 0) + 1;
    const rng = makeRng((state.seed ^ (state.shuffleSeq * 2654435761)) >>> 0);
    for (let i = toShuffle.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = toShuffle[i]; toShuffle[i] = toShuffle[j]; toShuffle[j] = tmp;
    }
    state.stock = toShuffle;
    state.discardPile = [top];
    return true;
  }

  function pushRecentAction(state, entry) {
    if (!state.recentActions) state.recentActions = [];
    state.recentActions.push(entry);
    if (state.recentActions.length > 40) state.recentActions.shift();
  }

  function recordActionMeta(s, origState, action) {
    s.seq = (origState.seq || 0) + 1;
    if (action && typeof action.reqId === 'string' && action.reqId.length > 0) {
      if (!Array.isArray(s.appliedReqIds)) s.appliedReqIds = [];
      s.appliedReqIds.push(action.reqId);
      if (s.appliedReqIds.length > 128) s.appliedReqIds.shift();
    }
  }

  function bumpControllerEpoch(origState) {
    const s = cloneState(origState);
    s.controllerEpoch = (origState.controllerEpoch || 0) + 1;
    s.seq = (origState.seq || 0) + 1;
    return s;
  }

  // Apply a game action onto a CLONE of state. Returns { ok, state, error, event }
  function applyAction(origState, action) {
    if (!origState || !action || typeof action !== 'object') {
      return { ok: false, error: 'invalid_action' };
    }
    // Idempotency, stale seq, and controllerEpoch checks MUST run before terminal phase check
    if (typeof action.reqId === 'string' && action.reqId.length > 0 &&
        Array.isArray(origState.appliedReqIds) && origState.appliedReqIds.includes(action.reqId)) {
      return { ok: true, state: origState, duplicate: true, event: null };
    }
    if (typeof action.seq === 'number' && Number.isFinite(action.seq) && action.seq < (origState.seq || 0)) {
      return { ok: true, state: origState, stale: true, event: null };
    }
    if (typeof action.controllerEpoch === 'number' && Number.isFinite(action.controllerEpoch) &&
        action.controllerEpoch < (origState.controllerEpoch || 0)) {
      return { ok: true, state: origState, stale: true, event: null };
    }
    if (origState.phase === 'over') {
      return { ok: false, error: 'game_over' };
    }
    const seat = action.seat != null ? action.seat : origState.currentPlayer;
    if (!Number.isInteger(seat) || seat !== origState.currentPlayer) {
      return { ok: false, error: 'not_your_turn' };
    }
    const s = cloneState(origState);
    const hand = s.hands[seat];

    if (action.type === 'drawStock') {
      if (s.phase !== 'draw') return { ok: false, error: 'wrong_phase' };
      if (s.stock.length === 0) {
        if (s.rules.exhaustRule === 'reshuffle' && reshuffleDiscardIntoStock(s)) {
          // Reshuffled successfully
        } else {
          finalizeRound(s, 'stock_empty', -1);
          recordActionMeta(s, origState, action);
          return { ok: true, state: s, event: { type: 'stock_empty', seat } };
        }
      }
      let card;
      if (action.forcedCard != null) {
        const maxId = deckSizeOf(s.rules) - 1;
        if (!Number.isInteger(action.forcedCard) || action.forcedCard < 0 || action.forcedCard > maxId || !s.stock.includes(action.forcedCard)) {
          return { ok: false, error: 'forced_card_not_in_stock' };
        }
        card = action.forcedCard;
        removeCardFromArr(s.stock, card);
      } else {
        card = s.stock.shift();
      }
      hand.push(card);
      s.phase = 'play';
      s.mustUseCard = null;
      s.pickedCountThisTurn = 0;
      const move = { type: 'drawStock', seat, card };
      s.moves.push(move);
      pushRecentAction(s, { type: 'drawStock', seat, turn: s.turnNumber });
      recordActionMeta(s, origState, action);
      return { ok: true, state: s, event: move };
    }

    if (action.type === 'pickupDiscard') {
      if (s.phase !== 'draw') return { ok: false, error: 'wrong_phase' };
      const idx = action.index;
      if (!Number.isInteger(idx) || idx < 0 || idx >= s.discardPile.length) {
        return { ok: false, error: 'invalid_discard_index' };
      }
      const targetCard = s.discardPile[idx];
      const picked = s.discardPile.slice(idx);
      const testHand = hand.concat(picked);
      if (!canUseCardImmediately(testHand, s.tableMelds, targetCard, s.rules, s.rules.mustDiscardLast)) {
        return { ok: false, error: 'must_use_target_immediately' };
      }
      s.discardPile = s.discardPile.slice(0, idx);
      for (let i = 0; i < picked.length; i++) {
        hand.push(picked[i]);
        if (!s.knownCards[seat].includes(picked[i])) s.knownCards[seat].push(picked[i]);
      }
      s.phase = 'play';
      s.mustUseCard = targetCard;
      s.pickedCountThisTurn = picked.length;
      const move = { type: 'pickupDiscard', seat, index: idx, targetCard, cards: picked.slice() };
      s.moves.push(move);
      pushRecentAction(s, { type: 'pickupDiscard', seat, targetCard, count: picked.length, turn: s.turnNumber });
      recordActionMeta(s, origState, action);
      return { ok: true, state: s, event: move };
    }

    if (action.type === 'meld') {
      if (s.phase !== 'play') return { ok: false, error: 'wrong_phase' };
      const cards = action.cards;
      if (!Array.isArray(cards) || cards.length < 3) return { ok: false, error: 'invalid_meld' };
      for (const c of cards) {
        if (!hand.includes(c)) return { ok: false, error: 'card_not_in_hand' };
      }
      const info = analyzeMeld(cards, s.rules);
      if (!info) return { ok: false, error: 'invalid_meld' };

      const remaining = hand.filter(c => !cards.includes(c));
      if (s.rules.mustDiscardLast && remaining.length === 0) {
        return { ok: false, error: 'must_discard_last' };
      }
      const usesMust = s.mustUseCard !== null && cards.includes(s.mustUseCard);
      const nextMust = usesMust ? null : s.mustUseCard;

      const newMeld = {
        id: s.nextMeldId++,
        kind: info.kind,
        setFace: info.setFace,
        suit: info.suit,
        minRank: info.minRank,
        maxRank: info.maxRank,
        creator: seat,
        entries: info.entries.map(e => ({
          card: e.card,
          owner: seat,
          rankAs: e.rankAs,
          pts: e.pts,
          seq: s.nextEntrySeq++
        }))
      };
      const nextMelds = s.tableMelds.concat([newMeld]);

      // Anti-deadlock guard: if mustUseCard was not consumed, it must STILL be usable afterward!
      if (nextMust !== null && !canUseCardImmediately(remaining, nextMelds, nextMust, s.rules, s.rules.mustDiscardLast)) {
        return { ok: false, error: 'would_strand_must_use' };
      }

      s.hands[seat] = remaining;
      for (const c of cards) removeCardFromArr(s.knownCards[seat], c);
      s.tableMelds = nextMelds;
      s.mustUseCard = nextMust;
      const move = { type: 'meld', seat, cards: cards.slice().sort((a, b) => a - b), meldId: newMeld.id, pts: info.totalPoints, kind: info.kind };
      s.moves.push(move);
      pushRecentAction(s, { type: 'meld', seat, cards: move.cards.slice(), pts: info.totalPoints, kind: info.kind, turn: s.turnNumber });

      if (remaining.length === 0) {
        finalizeRound(s, 'go_out', seat);
      }
      recordActionMeta(s, origState, action);
      return { ok: true, state: s, event: move };
    }

    if (action.type === 'layoff') {
      if (s.phase !== 'play') return { ok: false, error: 'wrong_phase' };
      const card = action.card;
      if (!Number.isInteger(card) || !hand.includes(card)) return { ok: false, error: 'card_not_in_hand' };
      const mIdx = s.tableMelds.findIndex(m => m.id === action.meldId);
      if (mIdx === -1) return { ok: false, error: 'meld_not_found' };
      const meld = s.tableMelds[mIdx];
      const opts = getLayoffOptions(card, meld, s.rules);
      if (opts.length === 0) return { ok: false, error: 'invalid_layoff' };

      let chosen = opts[0];
      if (action.end) {
        const hit = opts.find(o => o.end === action.end);
        if (hit) chosen = hit;
      } else if (opts.length > 1) {
        opts.sort((a, b) => b.pts - a.pts);
        chosen = opts[0];
      }

      const remaining = hand.slice();
      removeCardFromArr(remaining, card);
      if (s.rules.mustDiscardLast && remaining.length === 0) {
        return { ok: false, error: 'must_discard_last' };
      }

      const entry = { card, owner: seat, rankAs: chosen.rankAs, pts: chosen.pts, seq: s.nextEntrySeq++ };
      meld.entries.push(entry);
      if (meld.kind === 'run') {
        meld.entries.sort((a, b) => a.rankAs - b.rankAs);
        if (chosen.rankAs < meld.minRank) meld.minRank = chosen.rankAs;
        if (chosen.rankAs > meld.maxRank) meld.maxRank = chosen.rankAs;
      }

      const usesMust = s.mustUseCard !== null && card === s.mustUseCard;
      const nextMust = usesMust ? null : s.mustUseCard;
      if (nextMust !== null && !canUseCardImmediately(remaining, s.tableMelds, nextMust, s.rules, s.rules.mustDiscardLast)) {
        return { ok: false, error: 'would_strand_must_use' };
      }

      s.hands[seat] = remaining;
      removeCardFromArr(s.knownCards[seat], card);
      s.mustUseCard = nextMust;
      const move = { type: 'layoff', seat, card, meldId: meld.id, meldOwner: meld.creator, end: chosen.end, rankAs: chosen.rankAs, pts: chosen.pts };
      s.moves.push(move);
      pushRecentAction(s, { type: 'layoff', seat, card, meldId: meld.id, meldOwner: meld.creator, pts: chosen.pts, turn: s.turnNumber });

      if (remaining.length === 0) {
        finalizeRound(s, 'go_out', seat);
      }
      recordActionMeta(s, origState, action);
      return { ok: true, state: s, event: move };
    }

    if (action.type === 'discard') {
      if (s.phase !== 'play') return { ok: false, error: 'wrong_phase' };
      if (s.mustUseCard !== null) return { ok: false, error: 'must_use_target_first' };
      const card = action.card;
      if (!Number.isInteger(card) || !hand.includes(card)) return { ok: false, error: 'card_not_in_hand' };

      removeCardFromArr(hand, card);
      removeCardFromArr(s.knownCards[seat], card);
      s.discardPile.push(card);
      s.pickedCountThisTurn = 0;
      const move = { type: 'discard', seat, card };
      s.moves.push(move);
      pushRecentAction(s, { type: 'discard', seat, card, turn: s.turnNumber });

      if (hand.length === 0) {
        finalizeRound(s, 'go_out', seat);
        recordActionMeta(s, origState, action);
        return { ok: true, state: s, event: move };
      }
      // Next player's turn
      s.currentPlayer = (seat + 1) % s.playerCount;
      s.phase = 'draw';
      s.turnNumber += 1;
      // Check stock exhaustion if rule is endRound
      if (s.stock.length === 0) {
        if (s.rules.exhaustRule === 'reshuffle') {
          if (!reshuffleDiscardIntoStock(s)) finalizeRound(s, 'stock_empty', -1);
        } else {
          finalizeRound(s, 'stock_empty', -1);
        }
      }
      recordActionMeta(s, origState, action);
      return { ok: true, state: s, event: move };
    }

    return { ok: false, error: 'unknown_action' };
  }

  // Strictly isolated public view for AI / Eval / Spectator
  function buildVisibleState(state, seat) {
    const isSpec = !Number.isInteger(seat) || seat < 0 || seat >= state.playerCount;
    const meldedPoints = computeMeldedPoints(state);
    return {
      seat: isSpec ? -1 : seat,
      playerCount: state.playerCount,
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      currentPlayer: state.currentPlayer,
      dealer: state.dealer,
      turnNumber: state.turnNumber,
      myHand: isSpec ? [] : state.hands[seat].slice(),
      handCounts: Array.isArray(state.handCounts) ? state.handCounts.slice() : state.hands.map(h => h.length),
      stockCount: Number.isInteger(state.stockCount) ? state.stockCount : state.stock.length,
      discardPile: state.discardPile.slice(),
      tableMelds: state.tableMelds.map(m => ({
        id: m.id,
        kind: m.kind,
        setFace: m.setFace,
        suit: m.suit,
        minRank: m.minRank,
        maxRank: m.maxRank,
        creator: m.creator,
        entries: m.entries.map(e => ({ card: e.card, owner: e.owner, rankAs: e.rankAs, pts: e.pts, seq: e.seq }))
      })),
      meldedPoints,
      knownOpponentCards: state.knownCards.map((k, idx) => idx === seat ? [] : k.slice()),
      matchScores: state.matchScores.slice(),
      mustUseCard: (!isSpec && state.currentPlayer === seat) ? state.mustUseCard : null,
      recentActions: state.recentActions ? state.recentActions.map(a => Object.assign({}, a)) : []
    };
  }

  // Canonical outbound state sanitizer (zero dependency on external globals; strips all private side channels)
  function sanitizeStateForPlayer(state, playerId) {
    if (!state || typeof state !== 'object') return null;
    const isValidSeat = Number.isInteger(playerId) && playerId >= 0 && playerId < state.playerCount;
    const safeSeat = isValidSeat ? playerId : -1;
    const hands = (state.hands || []).map((h, idx) => (isValidSeat && idx === safeSeat && Array.isArray(h)) ? h.slice() : []);
    const handCounts = Array.isArray(state.handCounts) ? state.handCounts.slice() : (state.hands || []).map(h => Array.isArray(h) ? h.length : 0);
    const stockCount = Number.isInteger(state.stockCount) ? state.stockCount : (Array.isArray(state.stock) ? state.stock.length : 0);
    const safeMoves = (state.moves || []).map(mv => {
      const copy = Object.assign({}, mv);
      if (Array.isArray(mv.cards)) copy.cards = mv.cards.slice();
      if (copy.type === 'drawStock' && copy.seat !== safeSeat) copy.card = -1;
      return copy;
    });
    const out = {
      rules: Object.assign({}, state.rules),
      playerCount: state.playerCount,
      dealer: state.dealer,
      currentPlayer: state.currentPlayer,
      phase: state.phase,
      roundNumber: state.roundNumber,
      turnNumber: state.turnNumber,
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      appliedReqIds: [],
      seed: 0,
      shuffleSeq: 0,
      hands,
      handCounts,
      stock: [],
      stockCount,
      discardPile: (state.discardPile || []).slice(),
      tableMelds: (state.tableMelds || []).map(m => ({
        id: m.id,
        kind: m.kind,
        setFace: m.setFace,
        suit: m.suit,
        minRank: m.minRank,
        maxRank: m.maxRank,
        creator: m.creator,
        entries: (m.entries || []).map(e => ({ card: e.card, owner: e.owner, rankAs: e.rankAs, pts: e.pts, seq: e.seq }))
      })),
      nextMeldId: state.nextMeldId,
      nextEntrySeq: state.nextEntrySeq,
      mustUseCard: (isValidSeat && state.currentPlayer === safeSeat) ? state.mustUseCard : null,
      pickedCountThisTurn: state.pickedCountThisTurn || 0,
      knownCards: (state.knownCards || []).map(k => Array.isArray(k) ? k.slice() : []),
      matchScores: (state.matchScores || []).slice(),
      initialMatchScores: (state.initialMatchScores || []).slice(),
      initialHands: [],
      initialStock: [],
      initialDiscard: [],
      moves: safeMoves,
      recentActions: Array.isArray(state.recentActions) ? state.recentActions.map(a => Object.assign({}, a)) : [],
      goOutSeat: state.goOutSeat,
      endReason: state.endReason,
      result: state.result ? {
        endReason: state.result.endReason,
        goOutSeat: state.result.goOutSeat,
        meldedPoints: state.result.meldedPoints.slice(),
        deadwoodPoints: state.result.deadwoodPoints.slice(),
        roundDelta: state.result.roundDelta.slice(),
        matchScoresAfter: state.result.matchScoresAfter.slice(),
        matchWinner: state.result.matchWinner,
        matchWinners: state.result.matchWinners ? state.result.matchWinners.slice() : []
      } : null,
      puzzleId: state.puzzleId || null,
      cryptoVerified: Boolean(state.cryptoVerified)
    };
    return out;
  }

  // Export RUMMY500-RECORD v1 text
  function exportRecord(state, meta) {
    const payload = {
      version: 1,
      rules: state.rules,
      dealer: state.dealer,
      roundNumber: state.roundNumber,
      seed: state.seed,
      initialMatchScores: state.initialMatchScores,
      initialHands: state.initialHands.map(h => h.map(PC.cardCode)),
      initialStock: state.initialStock.map(PC.cardCode),
      initialDiscard: state.initialDiscard.map(PC.cardCode),
      moves: state.moves.map(mv => {
        if (mv.type === 'drawStock') return { t: 'd', s: mv.seat, c: PC.cardCode(mv.card) };
        if (mv.type === 'pickupDiscard') return { t: 'p', s: mv.seat, i: mv.index };
        if (mv.type === 'meld') return { t: 'm', s: mv.seat, cs: mv.cards.map(PC.cardCode) };
        if (mv.type === 'layoff') return { t: 'l', s: mv.seat, c: PC.cardCode(mv.card), m: mv.meldId, e: mv.end };
        if (mv.type === 'discard') return { t: 'x', s: mv.seat, c: PC.cardCode(mv.card) };
        return mv;
      })
    };
    if (meta && meta.cryptoProof) payload.cryptoProof = meta.cryptoProof;
    return RECORD_HEADER + '\n' + JSON.stringify(payload);
  }

  // Parse & strictly replay-validate RUMMY500-RECORD v1
  function importRecord(text) {
    if (typeof text !== 'string') return { ok: false, error: 'invalid_text' };
    const trimmed = text.trim();
    if (!trimmed.startsWith(RECORD_HEADER)) return { ok: false, error: 'bad_header' };
    const jsonPart = trimmed.slice(RECORD_HEADER.length).trim();
    let data;
    try { data = JSON.parse(jsonPart); } catch { return { ok: false, error: 'bad_json' }; }
    if (!data || data.version !== 1 || !data.rules) return { ok: false, error: 'bad_version' };
    const rules = normalizeRules(data.rules);
    const n = rules.playerCount;
    if (!Array.isArray(data.initialHands) || data.initialHands.length !== n) return { ok: false, error: 'bad_hands' };
    if (!Array.isArray(data.initialStock) || !Array.isArray(data.initialDiscard)) return { ok: false, error: 'bad_deck' };

    const expectedSize = deckSizeOf(rules);
    const seen = new Set();
    function parseArr(arr) {
      const out = [];
      for (const tok of arr) {
        const id = typeof tok === 'number' ? tok : PC.parseCard(tok);
        if (!Number.isInteger(id) || id < 0 || id >= expectedSize || seen.has(id)) return null;
        seen.add(id);
        out.push(id);
      }
      return out;
    }

    const hands = [];
    for (let s = 0; s < n; s++) {
      const h = parseArr(data.initialHands[s]);
      if (!h) return { ok: false, error: 'duplicate_or_bad_card' };
      hands.push(h);
    }
    const stock = parseArr(data.initialStock);
    const discardPile = parseArr(data.initialDiscard);
    if (!stock || !discardPile || seen.size !== expectedSize) return { ok: false, error: 'deck_conservation_failed' };

    const normDealer = Number.isInteger(data.dealer) ? ((data.dealer % n) + n) % n : 0;
    let cur = createFromDeal({
      rules,
      dealer: normDealer,
      currentPlayer: (normDealer + 1) % n,
      roundNumber: data.roundNumber || 1,
      seed: data.seed || 1,
      matchScores: data.initialMatchScores,
      hands,
      stock,
      discardPile
    });
    const history = [cloneState(cur)];
    const moves = Array.isArray(data.moves) ? data.moves : [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      let act;
      if (m.t === 'd') act = { type: 'drawStock', seat: m.s, forcedCard: PC.parseCard(m.c) };
      else if (m.t === 'p') act = { type: 'pickupDiscard', seat: m.s, index: m.i };
      else if (m.t === 'm') act = { type: 'meld', seat: m.s, cards: (m.cs || []).map(PC.parseCard) };
      else if (m.t === 'l') act = { type: 'layoff', seat: m.s, card: PC.parseCard(m.c), meldId: m.m, end: m.e };
      else if (m.t === 'x') act = { type: 'discard', seat: m.s, card: PC.parseCard(m.c) };
      else return { ok: false, error: 'bad_move_at_' + i };
      const res = applyAction(cur, act);
      if (!res.ok) return { ok: false, error: 'illegal_move_at_' + i + '_' + res.error };
      cur = res.state;
      history.push(cloneState(cur));
    }
    return { ok: true, state: cur, history, cryptoProof: data.cryptoProof || null };
  }

  // Helper to build a conserved 52/54-card puzzle deal automatically filling remaining stock
  function buildPuzzleDeal(def) {
    const rules = normalizeRules(def.rules || DEFAULT_RULES);
    const n = rules.playerCount;
    const total = deckSizeOf(rules);
    const used = new Set();
    const parse = code => {
      const id = PC.parseCard(code);
      if (id < 0 || id >= total || used.has(id)) throw Error('Puzzle ' + def.id + ' bad/dup card: ' + code);
      used.add(id);
      return id;
    };
    const tableMelds = (def.tableMelds || []).map((m, i) => {
      const entries = m.cards.map(c => ({ card: parse(c.code), owner: c.owner, rankAs: c.rankAs }));
      const ranks = entries.map(e => e.rankAs);
      return {
        id: i + 1,
        kind: m.kind,
        setFace: m.kind === 'set' ? PC.faceOf(entries[0].card) : -1,
        suit: m.kind === 'run' ? PC.suitOf(entries.find(e => !isJoker(e.card)).card) : -1,
        minRank: Math.min(...ranks),
        maxRank: Math.max(...ranks),
        creator: m.creator,
        entries
      };
    });
    const hands = def.hands.map(list => list.map(parse));
    const discardPile = def.discard.map(parse);
    const stock = [];
    if (Array.isArray(def.stockTop)) {
      for (const code of def.stockTop) stock.push(parse(code));
    }
    for (let id = 0; id < total; id++) {
      if (!used.has(id)) stock.push(id);
    }
    const knownCards = Array.from({ length: n }, () => []);
    if (def.known) {
      for (const [seatStr, codes] of Object.entries(def.known)) {
        const s = Number(seatStr);
        knownCards[s] = codes.map(code => PC.parseCard(code));
      }
    }
    return {
      id: def.id,
      titleKey: def.titleKey,
      descKey: def.descKey,
      hintKey: def.hintKey,
      bestMoveHint: def.bestMoveHint,
      deal: {
        rules,
        dealer: (def.currentPlayer || 0) === 0 ? n - 1 : 0,
        currentPlayer: def.currentPlayer || 0,
        phase: def.phase || 'draw',
        mustUseCard: def.mustUseCard ? PC.parseCard(def.mustUseCard) : null,
        matchScores: def.matchScores || new Array(n).fill(0),
        hands,
        tableMelds,
        discardPile,
        stock,
        knownCards,
        puzzleId: def.id
      }
    };
  }

  // 10 Classic Rummy 500 Puzzles (deep pickup, layoff trap, ace dual-use, joker value, closeout race)
  const PUZZLES = [
    buildPuzzleDeal({
      id: 'p01',
      titleKey: 'pz1Title', descKey: 'pz1Desc', hintKey: 'pz1Hint',
      bestMoveHint: 'pickupDiscard:0',
      rules: { playerCount: 4, targetScore: 500 },
      hands: [
        ['SQ', 'SJ', 'HK', 'H10', 'C3', 'D4'],
        ['C6', 'D6', 'H6', 'S6', 'C8', 'D9'],
        ['C2', 'D2', 'H2', 'S2', 'C9', 'D7'],
        ['C4', 'D5', 'H5', 'S5', 'C7', 'D8']
      ],
      discard: ['SK', 'HQ', 'HJ', 'C5'],
      stockTop: ['D3']
    }),
    buildPuzzleDeal({
      id: 'p02',
      titleKey: 'pz2Title', descKey: 'pz2Desc', hintKey: 'pz2Hint',
      bestMoveHint: 'drawStock',
      rules: { playerCount: 4, targetScore: 500 },
      hands: [
        ['S10', 'S9', 'H2', 'D3', 'C6', 'D8'],
        ['C9'],
        ['C10', 'CJ', 'CQ', 'CK', 'CA'],
        ['D10', 'DJ', 'DQ', 'DK', 'DA']
      ],
      discard: ['S8', 'HK', 'HQ', 'H9', 'H5', 'C7', 'H4'],
      stockTop: ['S7']
    }),
    buildPuzzleDeal({
      id: 'p03',
      titleKey: 'pz3Title', descKey: 'pz3Desc', hintKey: 'pz3Hint',
      bestMoveHint: 'layoff:HA',
      phase: 'play',
      rules: { playerCount: 4, targetScore: 500 },
      hands: [
        ['HA', 'H10', 'D2', 'C5'],
        ['S3', 'S4', 'S5'],
        ['D6', 'D7', 'D8'],
        ['C6', 'C7', 'C8']
      ],
      tableMelds: [
        { kind: 'run', creator: 1, cards: [{ code: 'HJ', owner: 1, rankAs: 11 }, { code: 'HQ', owner: 1, rankAs: 12 }, { code: 'HK', owner: 1, rankAs: 13 }] }
      ],
      discard: ['S9']
    }),
    buildPuzzleDeal({
      id: 'p04',
      titleKey: 'pz4Title', descKey: 'pz4Desc', hintKey: 'pz4Hint',
      bestMoveHint: 'meld:SQ,SK,SA',
      phase: 'play',
      rules: { playerCount: 4, targetScore: 500, aceHighLow: true, aceLowAsOne: true },
      hands: [
        ['SA', 'S2', 'S3', 'SQ', 'SK', 'C4'],
        ['H5', 'H6', 'H7'],
        ['D5', 'D6', 'D7'],
        ['C5', 'C6', 'C7']
      ],
      discard: ['D9']
    }),
    buildPuzzleDeal({
      id: 'p05',
      titleKey: 'pz5Title', descKey: 'pz5Desc', hintKey: 'pz5Hint',
      bestMoveHint: 'layoff:HA',
      phase: 'play',
      rules: { playerCount: 4, targetScore: 500 },
      hands: [
        ['HA', 'C9'],
        ['S5', 'S6', 'S7'],
        ['D2', 'D3', 'D4'],
        ['C2', 'C3', 'C4']
      ],
      tableMelds: [
        { kind: 'set', creator: 2, cards: [{ code: 'CA', owner: 2, rankAs: 14 }, { code: 'DA', owner: 2, rankAs: 14 }, { code: 'SA', owner: 2, rankAs: 14 }] }
      ],
      discard: ['H8']
    }),
    buildPuzzleDeal({
      id: 'p06',
      titleKey: 'pz6Title', descKey: 'pz6Desc', hintKey: 'pz6Hint',
      bestMoveHint: 'pickupDiscard:0',
      rules: { playerCount: 2, targetScore: 500 },
      matchScores: [430, 445],
      hands: [
        ['CQ', 'CK', 'C9', 'D8', 'H8', 'S4', 'D3'],
        ['S9', 'S10', 'SJ', 'H2', 'H3', 'H4', 'C2']
      ],
      discard: ['CA', 'S8'],
      stockTop: ['D5']
    }),
    buildPuzzleDeal({
      id: 'p07',
      titleKey: 'pz7Title', descKey: 'pz7Desc', hintKey: 'pz7Hint',
      bestMoveHint: 'meld:SQ,SK,JR',
      phase: 'play',
      rules: { playerCount: 4, targetScore: 500, useJokers: true },
      hands: [
        ['JR', 'SQ', 'SK', 'C2', 'C3', 'D7'],
        ['H5', 'H6', 'H7'],
        ['D4', 'D5', 'D6'],
        ['C8', 'C9', 'C10']
      ],
      discard: ['H9']
    }),
    buildPuzzleDeal({
      id: 'p08',
      titleKey: 'pz8Title', descKey: 'pz8Desc', hintKey: 'pz8Hint',
      bestMoveHint: 'meld:C4,D4,H4',
      phase: 'play',
      rules: { playerCount: 4, targetScore: 500 },
      hands: [
        ['C4', 'D4', 'H4', 'SK', 'HQ', 'D9'],
        ['S2'],
        ['C6', 'C7', 'C8'],
        ['D6', 'D7', 'D8']
      ],
      discard: ['S3']
    }),
    buildPuzzleDeal({
      id: 'p09',
      titleKey: 'pz9Title', descKey: 'pz9Desc', hintKey: 'pz9Hint',
      bestMoveHint: 'discard:C2',
      phase: 'play',
      rules: { playerCount: 4, targetScore: 500 },
      hands: [
        ['H6', 'H8', 'C2', 'D9'],
        ['S3', 'S4', 'S5'],
        ['D3', 'D4', 'D5'],
        ['C3', 'C4', 'C5']
      ],
      known: { 1: ['H7'] },
      discard: ['S10']
    }),
    buildPuzzleDeal({
      id: 'p10',
      titleKey: 'pz10Title', descKey: 'pz10Desc', hintKey: 'pz10Hint',
      bestMoveHint: 'meld:DA,DK,DQ',
      phase: 'play',
      rules: { playerCount: 2, targetScore: 500, mustDiscardLast: false },
      matchScores: [465, 480],
      hands: [
        ['DA', 'DK', 'DQ'],
        ['SQ', 'SK', 'SA', 'HJ', 'H10']
      ],
      discard: ['C6']
    })
  ];

  const api = {
    RECORD_HEADER,
    DEFAULT_RULES,
    RULE_PRESETS,
    PUZZLES,
    negZero,
    isJoker,
    deckSizeOf,
    initialHandSize,
    normalizeRules,
    rulesEqual,
    rankValuePoints,
    cardDeadwoodValue,
    handDeadwood,
    makeRng,
    shuffleDeck,
    sortCardsByRank,
    sortCardsBySuit,
    checkSet,
    checkRun,
    analyzeMeld,
    getLayoffOptions,
    findMinimalMeldsWithCard,
    canUseCardImmediately,
    getPickableDiscardIndices,
    getAllLayoffs,
    findAllCandidateMelds,
    solveBestMelds,
    cloneState,
    createInitialState,
    createFromDeal,
    computeMeldedPoints,
    bumpControllerEpoch,
    applyAction,
    buildVisibleState,
    sanitizeStateForPlayer,
    exportRecord,
    importRecord
  };

  root.Rummy500Core = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
