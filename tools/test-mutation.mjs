// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 mutants, must kill 100%)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MUTANTS = [
  {
    name: 'M01: ignore aceHighLow=false flag in checkRun',
    file: 'rummy500-core.js',
    from: "if (rules.aceHighLow && hasAce) {",
    to:   "if (hasAce) { // MUT"
  },
  {
    name: 'M02: allow deep discard pickup without using targetCard',
    file: 'rummy500-core.js',
    from: "if (!canUseCardImmediately(testHand, s.tableMelds, targetCard, s.rules, s.rules.mustDiscardLast)) {",
    to:   "if (false) { // MUT"
  },
  {
    name: 'M03: allow discard while mustUseCard pending',
    file: 'rummy500-core.js',
    from: "if (s.mustUseCard !== null) return { ok: false, error: 'must_use_target_first' };",
    to:   "// MUT removed guard"
  },
  {
    name: 'M04: drop anti-deadlock strand guard in meld',
    file: 'rummy500-core.js',
    from: "if (nextMust !== null && !canUseCardImmediately(remaining, nextMelds, nextMust, s.rules, s.rules.mustDiscardLast)) {",
    to:   "if (false) { // MUT"
  },
  {
    name: 'M05: misattribute layoff points to meld creator instead of layer-off',
    file: 'rummy500-core.js',
    from: "const entry = { card, owner: seat, rankAs: chosen.rankAs, pts: chosen.pts, seq: s.nextEntrySeq++ };",
    to:   "const entry = { card, owner: meld.creator, rankAs: chosen.rankAs, pts: chosen.pts, seq: s.nextEntrySeq++ };"
  },
  {
    name: 'M06: allow 5-card Set',
    file: 'rummy500-core.js',
    from: "if (cards.length < 3 || cards.length > 4) return null;",
    to:   "if (cards.length < 3 || cards.length > 5) return null;"
  },
  {
    name: 'M07: allow Set layoff past 4 cards',
    file: 'rummy500-core.js',
    from: "if (meld.entries.length >= 4) return [];",
    to:   "if (meld.entries.length >= 5) return [];"
  },
  {
    name: 'M08: ignore aceLowAsOne=true (charge 15 for low A)',
    file: 'rummy500-core.js',
    from: "if (rankVal === 1) return rules && rules.aceLowAsOne ? 1 : 15;",
    to:   "if (rankVal === 1) return 15; // MUT"
  },
  {
    name: 'M09: allow >1 joker per natural in checkSet',
    file: 'rummy500-core.js',
    from: "if (naturals.length === 0 || jokers.length > naturals.length) return null;",
    to:   "if (naturals.length === 0) return null; // MUT"
  },
  {
    name: 'M10: skip record header validation',
    file: 'rummy500-core.js',
    from: "if (!trimmed.startsWith(RECORD_HEADER)) return { ok: false, error: 'bad_header' };",
    to:   "// MUT header unchecked"
  },
  {
    name: 'M11: flip roundDelta sign (deadwood - melded)',
    file: 'rummy500-core.js',
    from: "const d = negZero(meldedPoints[s] - deadwoodPoints[s]);",
    to:   "const d = negZero(deadwoodPoints[s] - meldedPoints[s]);"
  },
  {
    name: 'M12: fail to clear knownCards on discard',
    file: 'rummy500-core.js',
    from: "removeCardFromArr(s.knownCards[seat], card);\n      s.discardPile.push(card);",
    to:   "s.discardPile.push(card); // MUT"
  }
];

const work = mkdtempSync(join(tmpdir(), 'r500-mut-'));
try {
  // Copy only modules + quick test harnesses into isolated temp dir
  for (const f of ['poker-cards.js', 'rummy500-core.js', 'rummy500-ai.js']) {
    writeFileSync(join(work, f), readFileSync(f, 'utf8'));
  }
  const origCore = readFileSync('rummy500-core.js', 'utf8');
  const testScript = `
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    const PC = require('./poker-cards.js');
    const Core = require('./rummy500-core.js');
    const p = s => PC.parseCard(s);
    const std = Core.normalizeRules({});
    const jok = Core.normalizeRules({ useJokers: true });
    // M01
    assert.equal(Core.analyzeMeld([p('SA'), p('S2'), p('S3')], Core.normalizeRules({ aceHighLow: false })), null);
    // M02
    const sBadPick = Core.createFromDeal({ rules: { playerCount: 2 }, currentPlayer: 0, phase: 'draw', hands: [[p('C2'), p('D3')], [p('S4')]], discardPile: [p('HK')], stock: [p('S9')] });
    assert.equal(Core.applyAction(sBadPick, { type: 'pickupDiscard', index: 0 }).ok, false);
    // M03
    const sPend = Core.createFromDeal({ rules: { playerCount: 2 }, currentPlayer: 0, phase: 'play', mustUseCard: p('C7'), hands: [[p('C7'), p('C8'), p('C9'), p('D2')], [p('S4')]], discardPile: [p('S9')], stock: [p('D5')] });
    assert.equal(Core.applyAction(sPend, { type: 'discard', card: p('D2') }).ok, false);
    // M04
    const sStrand = Core.createFromDeal({ rules: { playerCount: 2 }, currentPlayer: 0, phase: 'play', mustUseCard: p('C7'), hands: [[p('C7'), p('C8'), p('C9'), p('D8'), p('H8')], [p('S2')]], discardPile: [p('S9')], stock: [p('D3')] });
    assert.equal(Core.applyAction(sStrand, { type: 'meld', cards: [p('C8'), p('D8'), p('H8')] }).ok, false);
    // M05 & M11
    const sLay = Core.createFromDeal({
      rules: { playerCount: 2 }, currentPlayer: 0, phase: 'play', hands: [[p('SJ')], [p('C2')]],
      tableMelds: [{ kind: 'run', suit: 3, minRank: 8, maxRank: 10, creator: 1, entries: [{ card: p('S8'), owner: 1, rankAs: 8, pts: 5 }, { card: p('S9'), owner: 1, rankAs: 9, pts: 5 }, { card: p('S10'), owner: 1, rankAs: 10, pts: 10 }] }],
      discardPile: [p('H5')], stock: [p('D4')]
    });
    const rLay = Core.applyAction(sLay, { type: 'layoff', card: p('SJ'), meldId: 1 });
    assert.equal(rLay.state.result.meldedPoints[0], 10);
    assert.equal(rLay.state.result.roundDelta[0], 10);
    // M06
    assert.equal(Core.analyzeMeld([p('C5'), p('D5'), p('H5'), p('S5'), p('JB')], jok), null);
    // M07
    assert.equal(Core.getLayoffOptions(p('JB'), { kind: 'set', setFace: 4, entries: [{ card: p('C5') }, { card: p('D5') }, { card: p('H5') }, { card: p('S5') }] }, jok).length, 0);
    // M08
    assert.equal(Core.analyzeMeld([p('SA'), p('S2'), p('S3')], std).totalPoints, 11);
    // M09
    assert.equal(Core.analyzeMeld([p('JB'), p('JR'), p('H5')], jok), null);
    // M10 (same-length 18-char forged header so JSON stays completely intact!)
    const g0 = Core.createInitialState({ rules: { playerCount: 2 }, seed: 7 });
    const rec = Core.exportRecord(g0);
    assert.equal(Core.importRecord(rec.replace('RUMMY500-RECORD v1', 'FAKE-500-RECORD v1')).ok, false);
    // M12
    const sKnown = Core.createFromDeal({ rules: { playerCount: 2 }, currentPlayer: 0, phase: 'play', hands: [[p('C2'), p('D3')], [p('S4')]], knownCards: [[p('C2')], []], discardPile: [p('S9')], stock: [p('D5')] });
    const rDisc = Core.applyAction(sKnown, { type: 'discard', card: p('C2') });
    assert.equal(rDisc.state.knownCards[0].includes(p('C2')), false);
  `;
  writeFileSync(join(work, 'probe.mjs'), testScript);

  // Confirm baseline passes
  execFileSync(process.execPath, [join(work, 'probe.mjs')], { stdio: 'pipe' });

  let killed = 0;
  for (const m of MUTANTS) {
    assert.ok(origCore.includes(m.from), 'Mutant anchor not found: ' + m.name);
    writeFileSync(join(work, m.file), origCore.replace(m.from, m.to));
    let failed = false;
    try {
      execFileSync(process.execPath, [join(work, 'probe.mjs')], { stdio: 'pipe' });
    } catch {
      failed = true;
    }
    if (failed) {
      killed++;
    } else {
      console.error('SURVIVED:', m.name);
    }
    writeFileSync(join(work, m.file), origCore);
  }
  assert.equal(killed, MUTANTS.length, `Only ${killed}/${MUTANTS.length} killed`);
  console.log(`PASS mutation: ${killed}/${MUTANTS.length} KILLED (100%)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
