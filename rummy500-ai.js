/*
 * Rummy 500 AI engine (Lv.1-Lv.6) & real-time Evaluation helper.
 * STRICT SIGHT ISOLATION: only reads visibleState (never touches state.hands or state.stock).
 * Exact delta-net scale alignment between drawStock and deep discard pickups,
 * plus zero-allocation CRN 1-ply world simulation for L6 human-ceiling play.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = (typeof module !== 'undefined' && module.exports)
    ? require('./poker-cards.js')
    : root.PokerCards;
  const Core = (typeof module !== 'undefined' && module.exports)
    ? require('./rummy500-core.js')
    : root.Rummy500Core;

  function makeRng(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function negZero(n) { return n === 0 ? 0 : n; }

  // Build unseen cards pool STRICTLY from public info + own hand
  function buildUnseenPool(vis) {
    const total = Core.deckSizeOf(vis.rules);
    const seen = new Uint8Array(total);
    for (let i = 0; i < vis.myHand.length; i++) seen[vis.myHand[i]] = 1;
    for (let i = 0; i < vis.discardPile.length; i++) seen[vis.discardPile[i]] = 1;
    for (let m = 0; m < vis.tableMelds.length; m++) {
      const ents = vis.tableMelds[m].entries;
      for (let j = 0; j < ents.length; j++) seen[ents[j].card] = 1;
    }
    if (Array.isArray(vis.knownOpponentCards)) {
      for (let s = 0; s < vis.knownOpponentCards.length; s++) {
        if (s === vis.seat) continue;
        const arr = vis.knownOpponentCards[s];
        for (let j = 0; j < arr.length; j++) seen[arr[j]] = 1;
      }
    }
    const pool = [];
    for (let c = 0; c < total; c++) {
      if (!seen[c]) pool.push(c);
    }
    return { pool, seen };
  }

  function minOppHandCount(vis) {
    let minC = 99;
    for (let s = 0; s < vis.playerCount; s++) {
      if (s === vis.seat) continue;
      if (vis.handCounts[s] < minC) minC = vis.handCounts[s];
    }
    return minC === 99 ? 7 : minC;
  }

  function layoffTableValue(card, tableMelds, rules) {
    let best = 0;
    for (let i = 0; i < tableMelds.length; i++) {
      const opts = Core.getLayoffOptions(card, tableMelds[i], rules);
      for (let j = 0; j < opts.length; j++) {
        if (opts[j].pts > best) best = opts[j].pts;
      }
    }
    return best;
  }

  // Synergy of keeping a card in hand (pairs, suited connectors, joker)
  function cardSynergy(card, hand, rules, unseen) {
    if (Core.isJoker(card)) return 40;
    const f = PC.faceOf(card);
    const s = PC.suitOf(card);
    const pts = Core.cardDeadwoodValue(card, rules);
    let syn = 0;
    let sameFace = 0;
    let nearSuit1 = 0;
    let nearSuit2 = 0;
    for (let i = 0; i < hand.length; i++) {
      const other = hand[i];
      if (other === card || Core.isJoker(other)) continue;
      const of = PC.faceOf(other);
      const os = PC.suitOf(other);
      if (of === f) sameFace++;
      if (os === s) {
        let d = Math.abs(of - f);
        if (rules.aceHighLow && (f === 0 || of === 0)) {
          const altF = f === 0 ? 13 : f;
          const altO = of === 0 ? 13 : of;
          d = Math.min(d, Math.abs(altF - altO));
        }
        if (d === 1) nearSuit1++;
        else if (d === 2) nearSuit2++;
      }
    }
    let faceLive = 0;
    if (unseen) {
      for (let st = 0; st < 4; st++) {
        if (st !== s && !unseen[st * 13 + f]) faceLive++;
      }
    } else {
      faceLive = 2;
    }
    if (sameFace >= 1) syn += (sameFace >= 2 ? 15 : (faceLive > 0 ? 7.5 + pts * 0.16 : 0.8));
    if (nearSuit1 >= 1) syn += (nearSuit1 >= 2 ? 16 : 7.5 + pts * 0.14);
    if (nearSuit2 >= 1) syn += 3.0 + pts * 0.06;
    return syn;
  }

  function handSynergySum(hand, rules, unseen) {
    let total = 0;
    for (let i = 0; i < hand.length; i++) {
      total += cardSynergy(hand[i], hand, rules, unseen);
    }
    return total * 0.45;
  }

  // Risk that discarding `card` helps an opponent's known pickup cards
  function opponentFeedRisk(card, vis) {
    if (Core.isJoker(card)) return 50;
    const f = PC.faceOf(card);
    const s = PC.suitOf(card);
    const pts = Core.cardDeadwoodValue(card, vis.rules);
    let risk = 0;
    if (Array.isArray(vis.knownOpponentCards)) {
      const nextSeat = (vis.seat + 1) % vis.playerCount;
      for (let p = 0; p < vis.playerCount; p++) {
        if (p === vis.seat) continue;
        const kList = vis.knownOpponentCards[p];
        if (!kList || !kList.length) continue;
        const pWeight = p === nextSeat ? 1.45 : 0.9;
        for (let j = 0; j < kList.length; j++) {
          const kc = kList[j];
          if (Core.isJoker(kc)) continue;
          const kf = PC.faceOf(kc), ks = PC.suitOf(kc);
          if (kf === f) risk += (8 + pts * 0.32) * pWeight;
          if (ks === s) {
            let d = Math.abs(kf - f);
            if (vis.rules.aceHighLow && (f === 0 || kf === 0)) {
              d = Math.min(d, Math.abs((f === 0 ? 13 : f) - (kf === 0 ? 13 : kf)));
            }
            if (d === 1) risk += (9 + pts * 0.32) * pWeight;
            else if (d === 2) risk += (3.8 + pts * 0.14) * pWeight;
          }
        }
      }
    }
    return risk;
  }

  // Danger based on recent public pickups and discards
  function recentDiscardFeedPenalty(card, vis) {
    if (!Array.isArray(vis.recentActions) || vis.recentActions.length === 0) return 0;
    const f = PC.faceOf(card);
    const s = PC.suitOf(card);
    let pen = 0;
    const nextSeat = (vis.seat + 1) % vis.playerCount;
    for (let i = Math.max(0, vis.recentActions.length - 12); i < vis.recentActions.length; i++) {
      const a = vis.recentActions[i];
      if (a.type === 'pickupDiscard' && a.seat !== vis.seat && a.targetCard != null && !Core.isJoker(a.targetCard)) {
        const tf = PC.faceOf(a.targetCard), ts = PC.suitOf(a.targetCard);
        const w = a.seat === nextSeat ? 1.25 : 0.7;
        if (tf === f) pen += 3.5 * w;
        if (ts === s && Math.abs(tf - f) <= 2) pen += 3.5 * w;
      }
      if (a.type === 'discard' && a.seat !== vis.seat && a.card != null && !Core.isJoker(a.card)) {
        if (PC.faceOf(a.card) === f) pen -= 1.0;
      }
    }
    return Math.max(-4, pen);
  }

  // Exact greedy-assisted immediate meld + layoff simulation
  function simulateImmediatePlayValue(hand, tableMelds, mustUseCard, rules) {
    const minRem = rules.mustDiscardLast ? 1 : 0;

    function cloneMeldsLite(melds) {
      return melds.map(m => ({
        id: m.id, kind: m.kind, setFace: m.setFace, suit: m.suit,
        minRank: m.minRank, maxRank: m.maxRank, creator: m.creator,
        entries: m.entries.slice()
      }));
    }

    function greedyLayoffs(startHand, meldsCopy) {
      const curHand = startHand.slice();
      let laidPts = 0;
      let changed = true;
      while (changed) {
        changed = false;
        if (curHand.length <= minRem) break;
        let bestL = null;
        for (let i = 0; i < curHand.length; i++) {
          const c = curHand[i];
          for (let m = 0; m < meldsCopy.length; m++) {
            const opts = Core.getLayoffOptions(c, meldsCopy[m], rules);
            for (let k = 0; k < opts.length; k++) {
              if (!bestL || opts[k].pts > bestL.pts) {
                bestL = { idx: i, card: c, meldIdx: m, opt: opts[k] };
              }
            }
          }
        }
        if (bestL) {
          laidPts += bestL.opt.pts;
          const m = meldsCopy[bestL.meldIdx];
          m.entries.push({ card: bestL.card, owner: 0, rankAs: bestL.opt.rankAs, pts: bestL.opt.pts });
          if (m.kind === 'run') {
            if (bestL.opt.rankAs < m.minRank) m.minRank = bestL.opt.rankAs;
            if (bestL.opt.rankAs > m.maxRank) m.maxRank = bestL.opt.rankAs;
          }
          curHand.splice(bestL.idx, 1);
          changed = true;
        }
      }
      return { rem: curHand, laidPts };
    }

    if (mustUseCard === null) {
      const sol = Core.solveBestMelds(hand, rules, { maxNodes: 200 });
      const lo = greedyLayoffs(sol.remaining, cloneMeldsLite(tableMelds).concat(
        sol.melds.map((m, idx) => ({
          id: 900 + idx, kind: m.info.kind, setFace: m.info.setFace, suit: m.info.suit,
          minRank: m.info.minRank, maxRank: m.info.maxRank, creator: 0,
          entries: m.info.entries.slice()
        }))
      ));
      const pts = sol.totalPoints + lo.laidPts;
      const dw = Core.handDeadwood(lo.rem, rules);
      return { immediatePts: pts, remaining: lo.rem, deadwood: dw, net: pts - dw, valid: true };
    }

    let bestNet = -Infinity;
    let bestRem = hand;
    let bestPts = 0;
    let bestValid = false;

    // Path A: mustUseCard in a new meld
    if (hand.length - 3 >= minRem) {
      const solA = Core.solveBestMelds(hand, rules, { mustInclude: mustUseCard, maxNodes: 240 });
      if (solA.melds.some(m => m.cards.includes(mustUseCard))) {
        const loA = greedyLayoffs(solA.remaining, cloneMeldsLite(tableMelds).concat(
          solA.melds.map((m, idx) => ({
            id: 900 + idx, kind: m.info.kind, setFace: m.info.setFace, suit: m.info.suit,
            minRank: m.info.minRank, maxRank: m.info.maxRank, creator: 0,
            entries: m.info.entries.slice()
          }))
        ));
        const ptsA = solA.totalPoints + loA.laidPts;
        const dwA = Core.handDeadwood(loA.rem, rules);
        const netA = ptsA - dwA;
        if (netA > bestNet) {
          bestNet = netA; bestRem = loA.rem; bestPts = ptsA; bestValid = true;
        }
      }
    }

    // Path B: mustUseCard directly laid off onto an existing table meld
    if (hand.length - 1 >= minRem) {
      for (let m = 0; m < tableMelds.length; m++) {
        const opts = Core.getLayoffOptions(mustUseCard, tableMelds[m], rules);
        if (!opts.length) continue;
        opts.sort((a, b) => b.pts - a.pts);
        const meldsCopy = cloneMeldsLite(tableMelds);
        const tm = meldsCopy[m];
        tm.entries.push({ card: mustUseCard, owner: 0, rankAs: opts[0].rankAs, pts: opts[0].pts });
        if (tm.kind === 'run') {
          if (opts[0].rankAs < tm.minRank) tm.minRank = opts[0].rankAs;
          if (opts[0].rankAs > tm.maxRank) tm.maxRank = opts[0].rankAs;
        }
        const afterMust = hand.filter(c => c !== mustUseCard);
        const solB = Core.solveBestMelds(afterMust, rules, { maxNodes: 200 });
        const loB = greedyLayoffs(solB.remaining, meldsCopy.concat(
          solB.melds.map((mm, idx) => ({
            id: 950 + idx, kind: mm.info.kind, setFace: mm.info.setFace, suit: mm.info.suit,
            minRank: mm.info.minRank, maxRank: mm.info.maxRank, creator: 0,
            entries: mm.info.entries.slice()
          }))
        ));
        const ptsB = opts[0].pts + solB.totalPoints + loB.laidPts;
        const dwB = Core.handDeadwood(loB.rem, rules);
        const netB = ptsB - dwB;
        if (netB > bestNet) {
          bestNet = netB; bestRem = loB.rem; bestPts = ptsB; bestValid = true;
        }
      }
    }

    if (!bestValid) {
      const dw = Core.handDeadwood(hand, rules);
      return { immediatePts: 0, remaining: hand, deadwood: dw, net: -dw, valid: false };
    }
    const dw = Core.handDeadwood(bestRem, rules);
    return { immediatePts: bestPts, remaining: bestRem, deadwood: dw, net: bestPts - dw, valid: true };
  }

  // Evaluate net hand score AFTER discarding the single best discard card from `rem`
  function bestDiscardFromRem(rem, vis, level, unseen) {
    if (rem.length === 0) return { card: -1, savedPts: 0, feedPen: 0 };
    let bestIdx = 0;
    let bestSc = -Infinity;
    for (let i = 0; i < rem.length; i++) {
      const sc = scoreDiscardCandidate(rem[i], rem, vis, level, unseen);
      if (sc > bestSc) { bestSc = sc; bestIdx = i; }
    }
    const chosen = rem[bestIdx];
    const savedPts = Core.cardDeadwoodValue(chosen, vis.rules);
    const feedPen = level >= 4 ? layoffTableValue(chosen, vis.tableMelds, vis.rules) * 1.15 : 0;
    return { card: chosen, savedPts, feedPen };
  }

  // Score how attractive discarding `card` is (higher = better to discard!)
  function scoreDiscardCandidate(card, hand, vis, level, unseen) {
    const rules = vis.rules;
    const pts = Core.cardDeadwoodValue(card, rules);
    const rest = hand.filter(c => c !== card);

    if (Core.isJoker(card)) return -250;

    const tableLayPts = layoffTableValue(card, vis.tableMelds, rules);
    let score = 0;

    if (level >= 3 && tableLayPts > 0) {
      score -= (level >= 5 ? 60 : 38) + tableLayPts * (level >= 5 ? 4.0 : 2.5);
    } else if (level === 2 && tableLayPts > 0) {
      score -= 8;
    }

    const minOpp = minOppHandCount(vis);
    const turnsLeftEst = Math.max(0.5, vis.stockCount / Math.max(2, vis.playerCount));
    // L5 slightly less tight on high-card gifting and synergy than L6
    if (level <= 2) {
      score += pts * 0.45;
    } else if (level === 3) {
      score += pts * 0.40;
    } else if (level === 4) {
      score += minOpp <= 2 ? pts * 0.35 : pts * 0.12;
    } else if (level === 5) {
      score += (minOpp <= 1 || turnsLeftEst <= 1.2) ? pts * 0.25 : 0;
    } else {
      score += (minOpp <= 1) ? pts * 0.12 : -pts * 0.28;
    }

    const syn = cardSynergy(card, rest, rules, level >= 4 ? unseen : null);
    score -= syn * (level >= 6 ? 2.25 : level === 5 ? 1.45 : level === 4 ? 1.10 : level === 3 ? 0.72 : 0.35);

    if (level >= 5) {
      score -= opponentFeedRisk(card, vis) * (level >= 6 ? 0.90 : 0.55);
    }
    if (level >= 6) {
      score -= recentDiscardFeedPenalty(card, vis) * 0.35;
    }
    return score;
  }

  // Unified TRUE NET VALUE of a post-action hand state (shared exact scale for stock AND discard!)
  function computeOutcomeUtility(sim, baseSim, pickedCount, vis, level, unseen) {
    const rules = vis.rules;
    const minOpp = minOppHandCount(vis);
    const canGoOut = sim.remaining.length === 0 || (!rules.mustDiscardLast && sim.remaining.length === 1);
    if (canGoOut) {
      const remLast = sim.remaining.length === 1 ? 0 : 0;
      return 300 + (sim.immediatePts - baseSim.immediatePts) * 2 + baseSim.deadwood - remLast;
    }

    const disc = bestDiscardFromRem(sim.remaining, vis, level, unseen);
    const remDWAfter = Math.max(0, sim.deadwood - disc.savedPts);
    const exactDeltaPts = sim.immediatePts - baseSim.immediatePts;
    const exactDeltaDW = remDWAfter - baseSim.deadwood;

    const turnsLeftEst = Math.max(0.5, vis.stockCount / Math.max(2, vis.playerCount));
    let dwWeight;
    if (level <= 2) {
      dwWeight = 0.25;
    } else if (level === 3) {
      dwWeight = 0.95;
    } else if (level === 4) {
      dwWeight = minOpp <= 1 ? 1.05 : 0.72;
    } else if (level === 5) {
      dwWeight = minOpp <= 1 ? 1.15 : minOpp === 2 ? 0.68 : 0.50;
    } else {
      dwWeight = minOpp <= 1 ? 1.35 : minOpp === 2 ? 0.58 : 0.40;
    }

    const synScale = level >= 6 ? Math.max(0.28, Math.min(0.65, turnsLeftEst / 5.5)) : level === 5 ? 0.35 : 0;
    const synDelta = synScale > 0
      ? (handSynergySum(sim.remaining, rules, unseen) - handSynergySum(baseSim.remaining, rules, unseen)) * synScale
      : 0;

    const cardBonus = 0;

    const util = exactDeltaPts - dwWeight * exactDeltaDW + synDelta - disc.feedPen + cardBonus;
    return negZero(Math.round(util * 100) / 100);
  }

  // Evaluate pickup risk & reward for discard pile cut index
  function scorePickupOption(vis, index, level, unseen, baseSimOpt) {
    const rules = vis.rules;
    const targetCard = vis.discardPile[index];
    const picked = vis.discardPile.slice(index);
    const candHand = vis.myHand.concat(picked);
    const sim = simulateImmediatePlayValue(candHand, vis.tableMelds, targetCard, rules);
    if (!sim.valid) return { ok: false, score: -9999, immediatePts: 0, addedDeadwood: 999, pickedCount: picked.length };

    const baseSim = baseSimOpt || simulateImmediatePlayValue(vis.myHand, vis.tableMelds, null, rules);
    const canGoOut = sim.remaining.length === 0 || (!rules.mustDiscardLast && sim.remaining.length === 1);
    const minOpp = minOppHandCount(vis);
    let score = computeOutcomeUtility(sim, baseSim, picked.length, vis, level, unseen);
    // Strong closeout trap guard when opponent holds 1 card and pickup adds excess deadwood
    if (level >= 5 && !canGoOut && minOpp <= 1 && sim.deadwood > baseSim.deadwood + 10) {
      score -= (sim.deadwood - baseSim.deadwood) * 0.55;
    }
    const remDW = sim.remaining.length === 0 ? 0 : sim.deadwood;

    return {
      ok: true,
      score: negZero(Math.round(score * 100) / 100),
      immediatePts: sim.immediatePts,
      addedDeadwood: negZero(remDW - baseSim.deadwood),
      pickedCount: picked.length,
      remCount: sim.remaining.length,
      canGoOut
    };
  }

  // Estimate TRUE expected net utility of drawing 1 unknown card from the stock (SAME exact scale!)
  function estimateStockBaseline(vis, level, crnSamples, unseen, baseSimOpt) {
    const baseSim = baseSimOpt || simulateImmediatePlayValue(vis.myHand, vis.tableMelds, null, vis.rules);
    if (level <= 2) return level === 1 ? 10 : 6;
    if (level === 3) return 10.5;
    if (level === 4) {
      const minOpp = minOppHandCount(vis);
      return minOpp <= 1 ? 7.5 : 5.5;
    }
    if (level === 5) {
      const minOpp = minOppHandCount(vis);
      return minOpp <= 1 ? 8.0 : 3.2;
    }
    const samples = (crnSamples && crnSamples.length > 0) ? crnSamples : [];
    if (samples.length === 0) return 0.0;

    let sum = 0;
    for (let k = 0; k < samples.length; k++) {
      const drawn = samples[k];
      const nextHand = vis.myHand.concat([drawn]);
      const layPts = layoffTableValue(drawn, vis.tableMelds, vis.rules);
      let sim;
      if (layPts > 0) {
        const rem = vis.myHand.slice();
        sim = { immediatePts: baseSim.immediatePts + layPts, remaining: rem, deadwood: baseSim.deadwood };
      } else {
        const dwAdded = Core.cardDeadwoodValue(drawn, vis.rules);
        sim = { immediatePts: baseSim.immediatePts, remaining: nextHand, deadwood: baseSim.deadwood + dwAdded };
      }
      sum += computeOutcomeUtility(sim, baseSim, 1, vis, level, unseen);
    }
    const minOpp = minOppHandCount(vis);
    const certAdj = minOpp <= 1 ? 2.5 : -2.0;
    return negZero(Math.round(((sum / samples.length) + certAdj) * 100) / 100);
  }

  // Decide action in 'draw' phase: drawStock OR pickupDiscard(index)
  function chooseDrawAction(vis, level, rng) {
    const pickable = [];
    for (let i = 0; i < vis.discardPile.length; i++) {
      const target = vis.discardPile[i];
      const candHand = vis.myHand.concat(vis.discardPile.slice(i));
      if (Core.canUseCardImmediately(candHand, vis.tableMelds, target, vis.rules, vis.rules.mustDiscardLast)) {
        pickable.push(i);
      }
    }
    if (pickable.length === 0) {
      return { type: 'drawStock', seat: vis.seat };
    }

    const { pool, seen } = buildUnseenPool(vis);
    const baseSim = simulateImmediatePlayValue(vis.myHand, vis.tableMelds, null, vis.rules);

    // L1: naive — skips legal pickups often, carelessly grabs deep junk piles
    if (level === 1) {
      if (rng() < 0.45) return { type: 'drawStock', seat: vis.seat };
      // Blindly grabs deepest legal pile half the time even if full of deadwood!
      if (rng() < 0.6) return { type: 'pickupDiscard', seat: vis.seat, index: pickable[0] };
      return { type: 'pickupDiscard', seat: vis.seat, index: pickable[Math.floor(rng() * pickable.length)] };
    }

    // L2: simple — checks only immediate points minus flat stack penalty (ignores opponent & deadwood)
    if (level === 2) {
      let bestIdx = -1;
      let bestVal = 11;
      for (let k = 0; k < pickable.length; k++) {
        const idx = pickable[k];
        const info = scorePickupOption(vis, idx, 2, seen, baseSim);
        if (!info.ok) continue;
        const val = info.immediatePts - info.pickedCount * 4.0 + (rng() - 0.5) * 18;
        if (val > bestVal) { bestVal = val; bestIdx = idx; }
      }
      if (bestIdx !== -1) return { type: 'pickupDiscard', seat: vis.seat, index: bestIdx };
      return { type: 'drawStock', seat: vis.seat };
    }

    // Pre-draw CRN samples OUTSIDE candidate loop for L5/L6
    let crnSamples = null;
    if (level >= 5 && pool.length > 0) {
      const crnRng = makeRng((vis.turnNumber * 1315423911) ^ (vis.stockCount * 2654435761) ^ (vis.discardPile.length * 97531) ^ (vis.seat + 7));
      const sampleCount = Math.min(level >= 6 ? 18 : 8, pool.length);
      crnSamples = new Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) {
        crnSamples[i] = pool[Math.floor(crnRng() * pool.length)];
      }
    }

    // Exact SAME-SCALE comparison between drawStock baseline and every legal discard cut!
    const stockBaseline = estimateStockBaseline(vis, level, crnSamples, seen, baseSim);
    let bestAct = { type: 'drawStock', seat: vis.seat };
    let bestScore = stockBaseline;

    for (let k = 0; k < pickable.length; k++) {
      const idx = pickable[k];
      const info = scorePickupOption(vis, idx, level, seen, baseSim);
      if (!info.ok) continue;
      let s = info.score;
      if (level === 3) s += (rng() - 0.5) * 18;
      else if (level === 4) s += (rng() - 0.5) * 8;
      else if (level === 5) s += (rng() - 0.5) * 2.5;
      if (s > bestScore) {
        bestScore = s;
        bestAct = { type: 'pickupDiscard', seat: vis.seat, index: idx };
      }
    }
    return bestAct;
  }

  // Decide ONE step in 'play' phase: meld | layoff | discard
  function choosePlayAction(vis, level, rng) {
    const rules = vis.rules;
    const hand = vis.myHand;
    const minRem = rules.mustDiscardLast ? 1 : 0;
    const { seen } = buildUnseenPool(vis);

    // 1. Mandatory mustUseCard fulfillment (NEVER strand!)
    if (vis.mustUseCard !== null) {
      const target = vis.mustUseCard;
      const candOptions = [];

      if (hand.length - 3 >= minRem) {
        const sol = Core.solveBestMelds(hand, rules, { mustInclude: target, maxNodes: 260 });
        const hitM = sol.melds.find(m => m.cards.includes(target));
        if (hitM && hand.length - hitM.cards.length >= minRem) {
          candOptions.push({
            score: hitM.info.totalPoints + sol.totalPoints * 0.4 + 2,
            action: { type: 'meld', seat: vis.seat, cards: hitM.cards.slice() }
          });
        }
        const mins = Core.findMinimalMeldsWithCard(hand, target, rules);
        for (const mm of mins) {
          if (hand.length - mm.cards.length < minRem) continue;
          candOptions.push({
            score: mm.info.totalPoints,
            action: { type: 'meld', seat: vis.seat, cards: mm.cards.slice() }
          });
        }
      }

      if (hand.length - 1 >= minRem) {
        for (let m = 0; m < vis.tableMelds.length; m++) {
          const opts = Core.getLayoffOptions(target, vis.tableMelds[m], rules);
          for (const opt of opts) {
            candOptions.push({
              score: opt.pts + 1.5,
              action: { type: 'layoff', seat: vis.seat, card: target, meldId: vis.tableMelds[m].id, end: opt.end }
            });
          }
        }
      }

      candOptions.sort((a, b) => b.score - a.score);
      if (candOptions.length > 0) {
        if (level === 1 && candOptions.length > 1 && rng() < 0.5) {
          return candOptions[candOptions.length - 1].action;
        }
        return candOptions[0].action;
      }
    }

    // 2. Free play: check optimal disjoint melds
    const sol = Core.solveBestMelds(hand, rules, { maxNodes: 260 });
    const playableMelds = sol.melds.filter(m => hand.length - m.cards.length >= minRem);

    if (playableMelds.length > 0) {
      const skipChance = level === 1 ? 0.38 : level === 2 ? 0.14 : 0;
      if (rng() >= skipChance) {
        playableMelds.sort((a, b) => b.info.totalPoints - a.info.totalPoints || b.cards.length - a.cards.length);
        return { type: 'meld', seat: vis.seat, cards: playableMelds[0].cards.slice() };
      }
    }

    // 3. Free play: layoffs onto existing table melds (own or opponent's — points always go to self!)
    const layoffs = Core.getAllLayoffs(hand, vis.tableMelds, rules)
      .filter(lo => hand.length - 1 >= minRem);
    if (layoffs.length > 0) {
      const skipChance = level === 1 ? 0.45 : level === 2 ? 0.22 : 0;
      if (rng() >= skipChance) {
        layoffs.sort((a, b) => b.pts - a.pts);
        const top = layoffs[0];
        return { type: 'layoff', seat: vis.seat, card: top.card, meldId: top.meldId, end: top.end };
      }
    }

    // 4. Discard phase
    const scored = hand.map(c => ({
      card: c,
      score: scoreDiscardCandidate(c, hand, vis, level, seen)
    }));
    scored.sort((a, b) => b.score - a.score);

    if (level === 1 && scored.length > 1) {
      const nonJ = scored.filter(x => !Core.isJoker(x.card));
      const pool = nonJ.length ? nonJ : scored;
      return { type: 'discard', seat: vis.seat, card: pool[Math.floor(rng() * pool.length)].card };
    }
    if (level === 2 && scored.length > 1 && rng() < 0.45) {
      return { type: 'discard', seat: vis.seat, card: scored[1].card };
    }
    if (level === 3 && scored.length > 1 && rng() < 0.18) {
      return { type: 'discard', seat: vis.seat, card: scored[1].card };
    }
    return { type: 'discard', seat: vis.seat, card: scored[0].card };
  }

  function chooseAction(vis, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 4));
    const gen = rng || makeRng((vis.turnNumber * 2654435761) ^ (vis.seat * 40503) ^ (vis.discardPile.length * 101));
    if (vis.phase === 'draw') return chooseDrawAction(vis, lv, gen);
    if (vis.phase === 'play') return choosePlayAction(vis, lv, gen);
    return null;
  }

  // Real-time evaluation payload for the "◎ Eval" panel
  function evaluatePosition(vis, opponentLevel) {
    if (!vis || vis.phase === 'over' || vis.seat < 0) return null;
    const lv = Math.max(1, Math.min(6, Number(opponentLevel) || 4));
    const { pool, seen } = buildUnseenPool(vis);
    const rules = vis.rules;

    if (vis.phase === 'draw') {
      const baseSim = simulateImmediatePlayValue(vis.myHand, vis.tableMelds, null, rules);
      const crnRng = makeRng((vis.turnNumber * 1315423911) ^ (vis.stockCount * 2654435761) ^ 991);
      const sampleCount = Math.min(18, pool.length);
      const crnSamples = new Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) crnSamples[i] = pool[Math.floor(crnRng() * pool.length)];
      const stockEv = estimateStockBaseline(vis, 6, crnSamples, seen, baseSim);

      const options = [{
        kind: 'drawStock',
        label: 'Stock',
        score: stockEv,
        pickedCount: 1,
        immediatePts: 0,
        addedDeadwood: 0,
        canGoOut: false
      }];

      for (let i = 0; i < vis.discardPile.length; i++) {
        const info = scorePickupOption(vis, i, 6, seen, baseSim);
        if (!info.ok) continue;
        options.push({
          kind: 'pickupDiscard',
          index: i,
          targetCard: vis.discardPile[i],
          score: info.score,
          pickedCount: info.pickedCount,
          immediatePts: info.immediatePts,
          addedDeadwood: info.addedDeadwood,
          canGoOut: Boolean(info.canGoOut)
        });
      }
      options.sort((a, b) => b.score - a.score);
      const myScore = vis.matchScores[vis.seat] || 0;
      const maxOpp = Math.max(...vis.matchScores.filter((_, idx) => idx !== vis.seat));
      const lvShift = (6 - lv) * 4;
      const winPct = Math.max(8, Math.min(95, Math.round(50 + (myScore - maxOpp) * 0.14 + (options[0].score > 15 ? 6 : 0) + lvShift)));
      return {
        phase: 'draw',
        winPct,
        stockEv,
        best: options[0],
        options: options.slice(0, 5),
        deadwood: Core.handDeadwood(vis.myHand, rules),
        minOppCards: minOppHandCount(vis)
      };
    }

    const recommended = choosePlayAction(vis, 6, makeRng(17));
    const discardRanking = vis.myHand.map(c => ({
      card: c,
      score: Math.round(scoreDiscardCandidate(c, vis.myHand, vis, 6, seen) * 10) / 10,
      feedsTable: layoffTableValue(c, vis.tableMelds, rules),
      oppRisk: Math.round(opponentFeedRisk(c, vis) * 10) / 10,
      pts: Core.cardDeadwoodValue(c, rules)
    })).sort((a, b) => b.score - a.score);

    const meldsSol = Core.solveBestMelds(vis.myHand, rules, { maxNodes: 260 });
    const layoffs = Core.getAllLayoffs(vis.myHand, vis.tableMelds, rules).sort((a, b) => b.pts - a.pts);

    const myScore = vis.matchScores[vis.seat] || 0;
    const maxOpp = Math.max(...vis.matchScores.filter((_, idx) => idx !== vis.seat));
    const lvShift = (6 - lv) * 4;
    const winPct = Math.max(8, Math.min(95, Math.round(50 + (myScore - maxOpp) * 0.14 + (meldsSol.totalPoints > 15 ? 7 : 0) + lvShift)));

    return {
      phase: 'play',
      winPct,
      best: recommended,
      bestMelds: meldsSol.melds.map(m => ({ cards: m.cards, pts: m.info.totalPoints, kind: m.info.kind })),
      layoffs: layoffs.slice(0, 5),
      discards: discardRanking.slice(0, 5),
      deadwood: Core.handDeadwood(vis.myHand, rules),
      mustUseCard: vis.mustUseCard
    };
  }

  const api = {
    buildUnseenPool,
    cardSynergy,
    scoreDiscardCandidate,
    scorePickupOption,
    chooseDrawAction,
    choosePlayAction,
    chooseAction,
    evaluatePosition
  };

  root.Rummy500AI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
