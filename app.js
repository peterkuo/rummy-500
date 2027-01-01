/*
 * Rummy 500 Classic — Main UI controller, state machine, pass-and-play curtain,
 * fan-spread deep discard pickup, layoff owner attribution, card tracker, live Eval,
 * puzzles, RUMMY500-RECORD save/load, share/QR, and P2P coordinator.
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function () {
  'use strict';

  const PC = window.PokerCards;
  const Core = window.Rummy500Core;
  const AI = window.Rummy500AI;
  const MP = window.MentalPoker;
  const Loc = window.Rummy500Locales;
  const P2P = window.Rummy500P2P || null; // Absent in offline HTML

  const STORE_KEY_PREFS = 'rummy-500:v1:prefs';
  const STORE_KEY_SCORES = 'rummy-500:v1:scores';
  const FEEDBACK_BASE = 'https://peterkuo.github.io/webApps/feedback/';

  // Safe storage accessor (avoids crashes in private browsing or restricted contexts)
  function getSafeStore() {
    try {
      const s = window['local' + 'Storage'];
      if (!s) return null;
      const probe = '__r500_probe__';
      s.setItem(probe, '1');
      s.removeItem(probe);
      return s;
    } catch {
      return null;
    }
  }
  const store = getSafeStore();

  function readJson(key, fallback) {
    if (!store) return fallback;
    try {
      const raw = store.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, val) {
    if (!store) return;
    try { store.setItem(key, JSON.stringify(val)); } catch { /* quota/private mode */ }
  }

  // Global error escape hatch
  function showFatal(msg) {
    const ov = document.getElementById('fatalOverlay');
    const txt = document.getElementById('fatalMsg');
    if (ov && txt) {
      txt.textContent = String(msg || 'Unexpected error');
      ov.hidden = false;
    }
  }
  window.addEventListener('error', ev => {
    if (ev && ev.message && !/ResizeObserver/i.test(ev.message)) {
      console.error('Fatal error:', ev.error || ev.message);
      showFatal(ev.message);
    }
  });
  window.addEventListener('unhandledrejection', ev => {
    const reason = ev && ev.reason;
    if (reason) console.error('Unhandled rejection:', reason);
  });

  // --- Persisted preferences & separated solo/multi scores ---
  const defaultPrefs = {
    schemaVersion: 1,
    lang: '', // '' = auto detect
    felt: 'pine',
    shellTheme: 'warm',
    shellCustomColor: '#e6dfd3',
    sideWidth: 344,
    fourColor: false,
    level: 4,
    sortMode: 'suit', // 'suit' | 'rank' | 'melds'
    assistPolicy: 'all',
    rules: Core.normalizeRules(Core.DEFAULT_RULES)
  };
  let prefs = Object.assign({}, defaultPrefs, readJson(STORE_KEY_PREFS, {}));
  prefs.rules = Core.normalizeRules(prefs.rules);

  const defaultScores = {
    schemaVersion: 1,
    solo: { rounds: 0, wins: 0, bestRound: 0, totalNet: 0 },
    multi: { rounds: 0, wins: 0, bestRound: 0, totalNet: 0 }
  };
  let savedScores = Object.assign({}, defaultScores, readJson(STORE_KEY_SCORES, {}));
  if (!savedScores.solo) savedScores.solo = Object.assign({}, defaultScores.solo);
  if (!savedScores.multi) savedScores.multi = Object.assign({}, defaultScores.multi);

  function savePrefs() { writeJson(STORE_KEY_PREFS, prefs); }
  function saveScores() { writeJson(STORE_KEY_SCORES, savedScores); }

  // --- Runtime Session State ---
  let lang = 'en';
  let appMode = 'solo'; // 'solo' | 'local' | 'p2p'
  let seatTypes = ['human', 'ai', 'ai', 'ai']; // length = rules.playerCount
  let seatLevels = [4, 4, 4, 4];
  let gameState = null;
  let undoStack = [];
  let redoStack = [];
  let selectedCards = [];
  let hintedCards = [];
  let sortMode = prefs.sortMode || 'suit';
  let evalEnabled = false;
  let currentTab = 'table';
  let sideTab = 'tracker';
  let passCurtainPending = false;
  let lastHumanSeat = -1;
  let roundResultDismissed = false;
  let aiTimer = null;
  let toastTimer = null;
  let scoreRecordedForRound = false;
  let matchScoresCarry = null;
  let roundNumberCarry = 1;
  let pendingUndoReq = null;
  let pendingConfirmFn = null;
  let puzzleHitBest = false;

  // P2P state
  let p2p = null;
  let p2pRole = 'player'; // 'player' | 'spectator'
  let p2pMySeat = 0;
  let p2pIsHost = false;
  let p2pRoomCode = '';
  let p2pSpectatorView = false;
  let p2pProofBundle = null;
  let p2pPeerSeats = new Map();
  let p2pReconnectTimers = new Map();
  let p2pSyncedRound = -1;
  let p2pSyncedSeq = -1;
  let actionReqCounter = 0;

  function nextReqId() {
    actionReqCounter += 1;
    return 'r500_' + Date.now().toString(36) + '_' + actionReqCounter;
  }

  function clearReconnectTimerForSeat(seat) {
    const tmr = p2pReconnectTimers.get(seat);
    if (tmr) {
      clearTimeout(tmr);
      p2pReconnectTimers.delete(seat);
    }
  }

  function resetRemoteSeatsToAi() {
    if (!Array.isArray(seatTypes)) return;
    for (let i = 1; i < seatTypes.length; i++) seatTypes[i] = 'ai';
    if (seatTypes.length > 0) seatTypes[0] = 'human';
  }

  function cleanup(opts) {
    const o = opts || {};
    clearTimeout(aiTimer);
    aiTimer = null;
    if (o.clearToast) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (o.closeP2P) {
      for (const tmr of p2pReconnectTimers.values()) clearTimeout(tmr);
      p2pReconnectTimers.clear();
      if (p2p) {
        if (o.leaveVoluntarily) p2p.leaveVoluntarily();
        else p2p.close();
        p2p = null;
      }
      p2pPeerSeats.clear();
      p2pIsHost = false;
      p2pSpectatorView = false;
      p2pMySeat = 0;
      p2pRoomCode = '';
      p2pProofBundle = null;
      p2pSyncedRound = -1;
      p2pSyncedSeq = -1;
      pendingUndoReq = null;
    }
  }

  // Helper: i18n text lookup (R095 no raw key fallback)
  function t(key, vars) {
    const pack = Loc.messages[lang] || Loc.messages.en;
    let str = pack[key] != null ? pack[key] : (Loc.messages.en[key] || '');
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        str = str.replaceAll('{' + k + '}', String(v));
      }
    }
    return str;
  }

  function toast(msg) {
    const el = document.getElementById('appToast');
    if (!el) return;
    el.textContent = msg;
    try {
      if (typeof el.showPopover === 'function') {
        if (!el.matches(':popover-open')) el.showPopover();
      } else {
        el.hidden = false;
      }
    } catch {
      el.hidden = false;
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) el.hidePopover();
        else el.hidden = true;
      } catch {
        el.hidden = true;
      }
    }, 1900);
  }

  function seatName(seat) {
    const base = t('playerShort', { n: seat + 1 });
    if (appMode === 'solo' && seat === 0) return t('seatYouTag', { seat: base });
    if (appMode === 'p2p' && !p2pSpectatorView && seat === p2pMySeat) return t('seatYouTag', { seat: base });
    if (seatTypes[seat] === 'ai') return t('aiSeatShort', { seat: base, lv: seatLevels[seat] });
    return base;
  }

  function isHumanTurn() {
    if (!gameState || gameState.phase === 'over') return false;
    if (p2pSpectatorView) return false;
    const s = gameState.currentPlayer;
    if (appMode === 'p2p') return s === p2pMySeat && seatTypes[s] === 'human';
    return seatTypes[s] === 'human';
  }

  function activeViewSeat() {
    if (!gameState) return 0;
    if (p2pSpectatorView) return -1;
    if (appMode === 'p2p') return p2pMySeat;
    if (appMode === 'local') {
      if (seatTypes[gameState.currentPlayer] === 'human') return gameState.currentPlayer;
      return Math.max(0, seatTypes.indexOf('human'));
    }
    return 0;
  }

  function humanSeatsCount() {
    return seatTypes.filter(x => x === 'human').length;
  }

  function isPassAndPlayActive() {
    return appMode === 'local' && humanSeatsCount() >= 2;
  }

  function isEvalAllowedForSeat(seat) {
    if (p2pSpectatorView) return false;
    if (appMode === 'solo') return true;
    const pol = prefs.assistPolicy || 'off';
    if (pol === 'off') return false;
    if (pol === 'all') return true;
    if (pol === 'seat0') return seat === 0;
    return false;
  }

  function ensureSeatArrays(n) {
    const types = [];
    const levels = [];
    for (let i = 0; i < n; i++) {
      if (appMode === 'solo') types.push(i === 0 ? 'human' : 'ai');
      else if (appMode === 'local') types.push(i < 2 ? 'human' : (seatTypes[i] || 'ai'));
      else types.push(seatTypes[i] || (i === 0 ? 'human' : 'ai'));
      levels.push(seatLevels[i] || prefs.level || 4);
    }
    // Guarantee at least 1 human in solo/local
    if (!types.includes('human')) types[0] = 'human';
    seatTypes = types;
    seatLevels = levels;
  }

  // Expose safe refresh check for site.js manual update
  window.rummy500CanRefresh = () => {
    return !gameState || gameState.phase === 'over' || gameState.moves.length === 0;
  };

  // --- Language & Appearance ---
  function resolveInitialLang() {
    const qp = new URLSearchParams(location.search).get('lang');
    if (qp && Loc.messages[qp]) return qp;
    if (prefs.lang && Loc.messages[prefs.lang]) return prefs.lang;
    return Loc.detectLanguage(navigator.languages, navigator.language);
  }

  function openConfirmDialog(title, desc, onConfirm) {
    const dlg = document.getElementById('confirmDialog');
    if (!dlg) { onConfirm(); return; }
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmDesc').textContent = desc;
    pendingConfirmFn = onConfirm;
    if (!dlg.open) dlg.showModal();
  }

  function matchesPuzzleBestMove(pz, action) {
    if (!pz || !pz.bestMoveHint || !action) return false;
    const parts = String(pz.bestMoveHint).split(':');
    const kind = parts[0];
    const arg = parts[1] || '';
    if (kind === 'drawStock') return action.type === 'drawStock';
    if (kind === 'pickupDiscard') return action.type === 'pickupDiscard' && action.index === Number(arg);
    if (kind === 'layoff') return action.type === 'layoff' && action.card === PC.parseCard(arg);
    if (kind === 'discard') return action.type === 'discard' && action.card === PC.parseCard(arg);
    if (kind === 'meld' && action.type === 'meld' && Array.isArray(action.cards)) {
      const want = arg.split(',').map(c => PC.parseCard(c.trim())).sort((a, b) => a - b);
      const got = action.cards.slice().sort((a, b) => a - b);
      return want.length === got.length && want.every((v, i) => v === got[i]);
    }
    return false;
  }

  function nextPuzzleAfter(puzzleId) {
    if (!puzzleId) return null;
    const idx = Core.PUZZLES.findIndex(x => x.id === puzzleId);
    if (idx < 0 || idx + 1 >= Core.PUZZLES.length) return null;
    return Core.PUZZLES[idx + 1];
  }

  function updateFeedbackLink() {
    const fl = document.getElementById('feedbackLink');
    if (!fl) return;
    const ver = typeof RELEASE === 'string' ? RELEASE : 'v004';
    fl.setAttribute('href', FEEDBACK_BASE + '?app=rummy-500&v=' + encodeURIComponent(ver) + '&lang=' + encodeURIComponent(lang));
  }

  function applyLanguage(newLang) {
    lang = Loc.messages[newLang] ? newLang : 'en';
    document.documentElement.lang = lang;
    document.documentElement.dir = Loc.isRtl(lang) ? 'rtl' : 'ltr';
    document.title = t('appTitle');

    for (const el of document.querySelectorAll('[data-text]')) {
      const key = el.dataset.text;
      // Preserve offline download <small> shortcut badge
      if (el.id === 'offline') continue;
      if (key.startsWith('help') && key !== 'help') {
        el.innerHTML = t(key);
      } else {
        el.textContent = t(key);
      }
    }

    // Update language selector value
    const langSel = document.getElementById('language');
    if (langSel) {
      langSel.value = prefs.lang || 'auto';
      const autoOpt = langSel.querySelector('option[value="auto"]');
      if (autoOpt) autoOpt.textContent = t('autoDetect');
    }
    const verEl = document.getElementById('version');
    if (verEl && typeof RELEASE === 'string') verEl.textContent = RELEASE + ' by TaiOne';
    const rClose = document.getElementById('resultCloseBtn');
    if (rClose) rClose.setAttribute('aria-label', t('close'));

    const swatchKeys = {
      warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss',
      stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut'
    };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    const shellGrp = document.getElementById('helpShellSwatches');
    if (shellGrp) shellGrp.setAttribute('aria-label', t('shellTheme'));
    const customInp = document.getElementById('helpShellColor');
    if (customInp) customInp.setAttribute('aria-label', t('shellCustom'));
    const customWrap = customInp?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.title = t('shellCustom');

    updateFeedbackLink();
    renderAll();
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-alt', '--line', '--ink', '--ink-soft', '--accent', '--accent-strong', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) {
    return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r];
  }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surfaceAlt = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      const accent = tone === 'dark' ? '#83d4ad' : '#284a3b';
      const accentStrong = tone === 'dark' ? '#9be0bf' : '#1e382c';
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-alt', rgbToHex(surfaceAlt));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--ink-soft', rgbToHex(muted));
      root.style.setProperty('--accent', accent);
      root.style.setProperty('--accent-strong', accentStrong);
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f4ec');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      const key = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.shell = key;
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === (SHELL_PRESETS[theme] ? theme : (theme === 'custom' ? '' : 'warm'));
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customInp = document.getElementById('helpShellColor');
    if (customInp) customInp.value = customHex;
    const customWrap = customInp?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', theme === 'custom');
  }

  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 344)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const rz = document.getElementById('paneResizer');
    if (rz) {
      rz.setAttribute('aria-valuenow', String(clamped));
      rz.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)))));
    }
    return clamped;
  }
  function initPaneResizer() {
    applySideWidth(prefs.sideWidth || 344);
    const rz = document.getElementById('paneResizer');
    if (!rz) return;
    let dragging = false, startX = 0, startW = 344;
    rz.addEventListener('pointerdown', ev => {
      if (window.innerWidth < 960) return;
      dragging = true;
      startX = ev.clientX;
      startW = clampSideWidth(prefs.sideWidth || 344);
      rz.classList.add('dragging');
      rz.setPointerCapture?.(ev.pointerId);
      ev.preventDefault();
    });
    rz.addEventListener('pointermove', ev => {
      if (!dragging) return;
      const isRtl = document.documentElement.dir === 'rtl';
      const delta = isRtl ? (ev.clientX - startX) : (startX - ev.clientX);
      prefs.sideWidth = applySideWidth(startW + delta);
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      rz.classList.remove('dragging');
      savePrefs();
    };
    rz.addEventListener('pointerup', endDrag);
    rz.addEventListener('pointercancel', endDrag);
    rz.addEventListener('dblclick', () => {
      prefs.sideWidth = applySideWidth(344);
      savePrefs();
    });
    rz.addEventListener('keydown', ev => {
      const step = ev.shiftKey ? 32 : 16;
      const isRtl = document.documentElement.dir === 'rtl';
      let next = null;
      if (ev.key === 'ArrowLeft') next = (prefs.sideWidth || 344) + (isRtl ? -step : step);
      else if (ev.key === 'ArrowRight') next = (prefs.sideWidth || 344) + (isRtl ? step : -step);
      else if (ev.key === 'Home') next = 344;
      if (next != null) {
        ev.preventDefault();
        prefs.sideWidth = applySideWidth(next);
        savePrefs();
      }
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth >= 960) applySideWidth(prefs.sideWidth || 344);
    });
  }

  function applyAppearance() {
    document.documentElement.setAttribute('data-felt', prefs.felt || 'pine');
    const feltEl = document.getElementById('helpFeltSelect');
    if (feltEl) feltEl.value = prefs.felt || 'pine';
    const fcEl = document.getElementById('helpFourColor');
    if (fcEl) fcEl.checked = Boolean(prefs.fourColor);
    const spEl = document.getElementById('helpAiSpeedSelect');
    if (spEl) spEl.value = prefs.aiSpeed || 'normal';
    applyShellTheme();
  }

  // --- Populate static controls ---
  function initSelectors() {
    const langSel = document.getElementById('language');
    if (langSel) {
      langSel.replaceChildren();
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = t('autoDetect');
      langSel.appendChild(autoOpt);
      for (const [code, label] of Object.entries(Loc.LANG_NAMES)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = label;
        langSel.appendChild(opt);
      }
      langSel.onchange = () => {
        prefs.lang = langSel.value === 'auto' ? '' : langSel.value;
        savePrefs();
        const resolved = prefs.lang || Loc.detectLanguage(navigator.languages, navigator.language);
        applyLanguage(resolved);
      };
    }

    const lvSel = document.getElementById('levelSelect');
    if (lvSel) {
      lvSel.replaceChildren();
      for (let lv = 1; lv <= 6; lv++) {
        const opt = document.createElement('option');
        opt.value = String(lv);
        opt.textContent = 'Lv.' + lv;
        lvSel.appendChild(opt);
      }
      lvSel.value = String(prefs.level || 4);
      lvSel.onchange = () => {
        const lv = Number(lvSel.value) || 4;
        prefs.level = lv;
        for (let i = 0; i < seatLevels.length; i++) seatLevels[i] = lv;
        savePrefs();
        renderAll();
      };
    }
  }

  // --- Game Lifecycle ---
  function startNewRound(opts) {
    cleanup({ closeP2P: false });
    const o = opts || {};
    const rules = Core.normalizeRules(o.rules || prefs.rules);
    if (!o.keepMatch && !o.puzzleDeal) {
      matchScoresCarry = null;
      roundNumberCarry = 1;
    }
    ensureSeatArrays(rules.playerCount);
    roundResultDismissed = false;
    scoreRecordedForRound = false;
    puzzleHitBest = false;
    selectedCards = [];
    hintedCards = [];
    undoStack = [];
    redoStack = [];
    passCurtainPending = false;
    lastHumanSeat = -1;

    if (o.puzzleDeal) {
      gameState = Core.createFromDeal(o.puzzleDeal);
    } else if (o.restoredState) {
      gameState = o.restoredState;
      undoStack = (o.history || []).slice(0, -1);
    } else {
      const dealer = o.dealer != null
        ? o.dealer
        : ((o.keepMatch && gameState) ? (gameState.dealer + 1) % rules.playerCount : (rules.playerCount - 1));
      gameState = Core.createInitialState({
        rules,
        dealer,
        roundNumber: roundNumberCarry,
        matchScores: matchScoresCarry || new Array(rules.playerCount).fill(0),
        presetDeck: o.presetDeck || null,
        cryptoVerified: Boolean(o.cryptoVerified)
      });
    }

    // Set cryptoVerified AFTER startNewRound when called from startP2PRound
    if (isPassAndPlayActive() && seatTypes[gameState.currentPlayer] === 'human') {
      passCurtainPending = true;
    }
    renderAll();
    maybeScheduleAI();
  }

  function startP2PRound() {
    if (!p2p || !p2pIsHost) return;
    if (gameState && gameState.roundNumber >= roundNumberCarry) {
      roundNumberCarry = gameState.roundNumber + 1;
    }
    const rules = Core.normalizeRules(prefs.rules);
    const ids = Array.from({ length: rules.playerCount }, (_, i) => 'p' + i);
    const deckSize = Core.deckSizeOf(rules);
    const handSize = Core.initialHandSize(rules.playerCount);
    const proto = MP.runFullProtocol(ids, { deckSize, handSize });
    const hands = proto.dealHands();
    const deck = [];
    for (let i = 0; i < rules.playerCount; i++) {
      for (const c of hands[ids[i]]) deck.push(c);
    }
    let flipped;
    while ((flipped = proto.flipNextPublicCard())) deck.push(flipped.card);
    p2pProofBundle = proto.buildProofBundle();
    const verified = MP.verifyProofBundle(p2pProofBundle).ok;

    startNewRound({ rules, presetDeck: deck, keepMatch: Boolean(matchScoresCarry) });
    // Explicitly assign cryptoVerified AFTER startNewRound()!
    gameState.cryptoVerified = verified;
    broadcastP2PState();
    renderAll();
  }

  function pushUndoSnapshot() {
    undoStack.push(Core.cloneState(gameState));
    if (undoStack.length > 160) undoStack.shift();
    redoStack = [];
  }

  function recordLocalScoreIfNeeded() {
    if (!gameState || gameState.phase !== 'over' || scoreRecordedForRound) return;
    // Never overwrite personal stats on puzzle practice!
    if (gameState.puzzleId) return;
    scoreRecordedForRound = true;
    const bucket = appMode === 'solo' ? savedScores.solo : savedScores.multi;
    const mySeat = activeViewSeat();
    if (mySeat < 0) return;
    const delta = gameState.result.roundDelta[mySeat] || 0;
    bucket.rounds += 1;
    bucket.totalNet += delta;
    if (delta > bucket.bestRound) bucket.bestRound = delta;
    const top = Math.max(...gameState.result.roundDelta);
    if (delta === top && delta > 0) bucket.wins += 1;
    saveScores();
  }

  function applyAndAdvance(action, fromRemote) {
    if (!gameState) return false;
    const reqId = (action && action.reqId) || nextReqId();
    const taggedAction = Object.assign({}, action, { reqId });

    // P2P guest NEVER runs local rules engine against a sanitized/empty-stock snapshot!
    if (appMode === 'p2p' && p2p && !p2pIsHost && !fromRemote) {
      if (gameState.phase === 'over') return false;
      p2p.sendTo(p2p.hostPeerId, {
        type: 'client_action',
        action: Object.assign({}, taggedAction, { seat: p2pMySeat })
      });
      return true;
    }

    const prevTurn = gameState.currentPlayer;
    const prevState = Core.cloneState(gameState);
    const res = Core.applyAction(gameState, taggedAction);
    if (!res.ok) {
      if (!fromRemote) handleActionError(res.error, taggedAction);
      return false;
    }
    if (res.duplicate || res.stale) return true;
    undoStack.push(prevState);
    if (undoStack.length > 160) undoStack.shift();
    redoStack = [];
    gameState = res.state;
    hintedCards = [];

    if (taggedAction.type === 'meld') {
      selectedCards = [];
    } else if (taggedAction.type === 'layoff' || taggedAction.type === 'discard') {
      selectedCards = selectedCards.filter(c => c !== taggedAction.card);
    } else if (taggedAction.type === 'pickupDiscard' && gameState.mustUseCard !== null) {
      selectedCards = [];
    }

    // Real-time puzzle bestMoveHint evaluation on first move
    if (prevState.moves.length === 0 && gameState.puzzleId && taggedAction.seat === 0) {
      const pz = Core.PUZZLES.find(x => x.id === gameState.puzzleId);
      if (pz && pz.bestMoveHint) {
        if (matchesPuzzleBestMove(pz, taggedAction)) {
          puzzleHitBest = true;
          toast(t('puzzleBestHit'));
        } else {
          toast(t('puzzleSuboptimal'));
        }
      }
    }

    // Detect round end
    if (gameState.phase === 'over') {
      matchScoresCarry = gameState.matchScores.slice();
      roundNumberCarry = gameState.roundNumber + 1;
      recordLocalScoreIfNeeded();
      if (gameState.puzzleId && taggedAction.seat === 0 && !puzzleHitBest) {
        toast(t('puzzleSolved'));
      }
    }

    // Pass-and-Play anti-peek curtain when turn passes between distinct human seats!
    if (isPassAndPlayActive() && gameState.phase !== 'over' && gameState.currentPlayer !== prevTurn) {
      if (seatTypes[gameState.currentPlayer] === 'human') {
        lastHumanSeat = prevTurn;
        passCurtainPending = true;
        selectedCards = [];
      }
    }

    if (appMode === 'p2p' && p2p && p2pIsHost) {
      broadcastP2PState();
    }

    renderAll();
    maybeScheduleAI();
    return true;
  }

  function handleActionError(err, action) {
    if (err === 'must_use_target_immediately') {
      const c = gameState.discardPile[action.index];
      toast(t('cannotPickHint', { c: PC.cardLabel(c) }));
    } else if (err === 'must_use_target_first') {
      toast(t('mustUseHint', { c: PC.cardLabel(gameState.mustUseCard) }));
    } else if (err === 'would_strand_must_use') {
      toast(t('wouldStrandHint', { c: PC.cardLabel(gameState.mustUseCard) }));
    } else if (err === 'invalid_meld') {
      toast(t('invalidMeldHint'));
    } else if (err === 'must_discard_last') {
      toast(t('mustDiscardLastHint'));
    } else if (err === 'invalid_layoff') {
      toast(t('noLayoffHint', { c: PC.cardLabel(action.card) }));
    } else {
      toast(err);
    }
  }

  let aiPendingRun = null;
  const AI_SPEED_MS = { slow: 1400, normal: 900, fast: 450 };
  function currentAiDelay() { return AI_SPEED_MS[prefs.aiSpeed] || AI_SPEED_MS.normal; }
  function setAiWaitingFlag(waiting) {
    const felt = document.querySelector('.table-felt');
    if (!felt) return;
    if (waiting) felt.dataset.aiWaiting = '1';
    else delete felt.dataset.aiWaiting;
  }
  function flushPendingPacing() {
    if (aiTimer && aiPendingRun) {
      const fn = aiPendingRun;
      clearTimeout(aiTimer);
      aiTimer = null;
      aiPendingRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    return false;
  }

  function maybeScheduleAI() {
    clearTimeout(aiTimer);
    aiTimer = null;
    aiPendingRun = null;
    setAiWaitingFlag(false);
    if (!gameState || gameState.phase === 'over') return;
    if (passCurtainPending) return;
    if (appMode === 'p2p' && !p2pIsHost) return;
    const seat = gameState.currentPlayer;
    if (seatTypes[seat] !== 'ai') return;
    const expectedEpoch = gameState.controllerEpoch || 0;
    const expectedSeq = gameState.seq || 0;
    const expectedRound = gameState.roundNumber;

    const runMove = () => {
      aiTimer = null;
      aiPendingRun = null;
      setAiWaitingFlag(false);
      if (!gameState || gameState.phase === 'over') return;
      if (gameState.currentPlayer !== seat || seatTypes[seat] !== 'ai') return;
      if ((gameState.controllerEpoch || 0) !== expectedEpoch || (gameState.seq || 0) !== expectedSeq || gameState.roundNumber !== expectedRound) return;
      const vis = Core.buildVisibleState(gameState, seat);
      const act = AI.chooseAction(vis, seatLevels[seat], Core.makeRng((Date.now() ^ (gameState.moves.length * 97)) >>> 0));
      if (act) applyAndAdvance(act, false);
    };
    aiPendingRun = runMove;
    setAiWaitingFlag(true);
    aiTimer = setTimeout(runMove, currentAiDelay());
  }

  // --- Undo / Forward ---
  function restoreWithMonotonicMeta(nextState) {
    const prevSeq = gameState ? (gameState.seq || 0) : 0;
    const prevEpoch = gameState ? (gameState.controllerEpoch || 0) : 0;
    nextState.seq = prevSeq + 1;
    nextState.controllerEpoch = prevEpoch + 1;
    return nextState;
  }

  function performUndo() {
    // P2P branch MUST precede local branches so online undo consent is never shadowed
    if (appMode === 'p2p' && p2p) {
      if (!p2pIsHost || (humanSeatsCount() >= 2 && gameState.phase !== 'over')) {
        const reqSeat = activeViewSeat();
        if (!Number.isInteger(reqSeat) || reqSeat < 0) return;
        p2p.broadcast({ type: 'undo_request', fromSeat: reqSeat }, 'player');
        toast(t('undoRequestTitle'));
        return;
      }
    }
    if (undoStack.length === 0) {
      toast(t('undoNotAvailable'));
      return;
    }
    clearTimeout(aiTimer);
    // In Solo vs AI, undo back cleanly to the last human decision (or step by 1 if currently human turn)
    if (appMode === 'solo') {
      const prevSeq = gameState ? (gameState.seq || 0) : 0;
      const prevEpoch = gameState ? (gameState.controllerEpoch || 0) : 0;
      let stepped = false;
      while (undoStack.length > 0) {
        redoStack.push(Core.cloneState(gameState));
        gameState = undoStack.pop();
        stepped = true;
        if (seatTypes[gameState.currentPlayer] === 'human') break;
      }
      if (!stepped) return;
      gameState.seq = prevSeq + 1;
      gameState.controllerEpoch = prevEpoch + 1;
      selectedCards = [];
      hintedCards = [];
      roundResultDismissed = false;
      renderAll();
      return;
    }

    // Human-to-Human consent rule (Pass & Play)
    if (appMode === 'local' && humanSeatsCount() >= 2 && gameState.phase !== 'over') {
      const reqSeat = activeViewSeat();
      pendingUndoReq = { fromSeat: reqSeat };
      document.getElementById('undoReqDesc').textContent = t('undoRequestDesc', { p: seatName(reqSeat) });
      const dlg = document.getElementById('undoReqDialog');
      if (dlg && !dlg.open) dlg.showModal();
      return;
    }
    redoStack.push(Core.cloneState(gameState));
    gameState = restoreWithMonotonicMeta(undoStack.pop());
    selectedCards = [];
    roundResultDismissed = false;
    if (appMode === 'p2p' && p2p && p2pIsHost) broadcastP2PState();
    renderAll();
  }

  function commitUndoOne() {
    if (undoStack.length === 0) return;
    clearTimeout(aiTimer);
    redoStack.push(Core.cloneState(gameState));
    gameState = restoreWithMonotonicMeta(undoStack.pop());
    selectedCards = [];
    hintedCards = [];
    roundResultDismissed = false;
    if (isPassAndPlayActive() && seatTypes[gameState.currentPlayer] === 'human') {
      passCurtainPending = true;
    }
    if (appMode === 'p2p' && p2p && p2pIsHost) broadcastP2PState();
    renderAll();
    maybeScheduleAI();
  }

  function performRedo() {
    if (redoStack.length === 0) {
      toast(t('redoNotAvailable'));
      return;
    }
    clearTimeout(aiTimer);
    undoStack.push(Core.cloneState(gameState));
    gameState = restoreWithMonotonicMeta(redoStack.pop());
    selectedCards = [];
    hintedCards = [];
    if (appMode === 'p2p' && p2p && p2pIsHost) broadcastP2PState();
    renderAll();
    maybeScheduleAI();
  }

  // --- P2P Messaging (canonical core sanitizer + monotonic (roundNumber, seq) guard) ---
  function buildP2PSyncPacket(forSeat, isSpectator) {
    const s = gameState;
    if (!s) return null;
    const targetSeat = (!isSpectator && Number.isInteger(forSeat) && forSeat >= 0) ? forSeat : -1;
    const safe = Core.sanitizeStateForPlayer(s, targetSeat);
    if (!safe) return null;
    return Object.assign({}, safe, {
      type: 'state_sync',
      seat: targetSeat,
      seatTypes: seatTypes.slice(),
      seatLevels: seatLevels.slice()
    });
  }

  function broadcastP2PState() {
    if (!p2p || !p2pIsHost || !gameState) return;
    for (const [peerId, entry] of p2p.conns) {
      if (!entry.open) continue;
      if (entry.role === 'spectator') {
        p2p.sendTo(peerId, buildP2PSyncPacket(-1, true));
      } else {
        const seat = p2pPeerSeats.get(peerId);
        if (!Number.isInteger(seat)) continue;
        p2p.sendTo(peerId, buildP2PSyncPacket(seat, false));
      }
    }
  }

  function applyRemoteStateSync(msg) {
    if (!msg || typeof msg !== 'object') return;
    const msgRound = Number.isInteger(msg.roundNumber) ? msg.roundNumber : 1;
    const msgSeq = Number.isInteger(msg.seq) ? msg.seq : 0;
    if (msgRound < p2pSyncedRound || (msgRound === p2pSyncedRound && msgSeq < p2pSyncedSeq)) {
      return;
    }
    p2pSyncedRound = msgRound;
    p2pSyncedSeq = msgSeq;

    const n = (msg.rules && msg.rules.playerCount) || 4;
    const safeHands = Array.isArray(msg.hands)
      ? msg.hands.map(h => Array.isArray(h) ? h.slice() : [])
      : Array.from({ length: n }, () => []);
    const safeKnown = Array.isArray(msg.knownCards)
      ? msg.knownCards.map(k => Array.isArray(k) ? k.slice() : [])
      : Array.from({ length: n }, () => []);
    const counts = Array.isArray(msg.handCounts) ? msg.handCounts.slice() : safeHands.map(h => h.length);
    const stockCount = Math.max(0, Number.isInteger(msg.stockCount) ? msg.stockCount : 0);
    seatTypes = Array.isArray(msg.seatTypes) ? msg.seatTypes.slice() : seatTypes;
    seatLevels = Array.isArray(msg.seatLevels) ? msg.seatLevels.slice() : seatLevels;

    gameState = {
      rules: Core.normalizeRules(msg.rules || prefs.rules),
      playerCount: n,
      dealer: Number.isInteger(msg.dealer) ? msg.dealer : 0,
      currentPlayer: Number.isInteger(msg.currentPlayer) ? msg.currentPlayer : 0,
      phase: msg.phase || 'draw',
      roundNumber: msgRound,
      turnNumber: Number.isInteger(msg.turnNumber) ? msg.turnNumber : 1,
      seq: msgSeq,
      controllerEpoch: Number.isInteger(msg.controllerEpoch) ? msg.controllerEpoch : 0,
      appliedReqIds: [],
      seed: 0,
      hands: safeHands,
      handCounts: counts,
      stock: [],
      stockCount,
      discardPile: Array.isArray(msg.discardPile) ? msg.discardPile.slice() : [],
      tableMelds: Array.isArray(msg.tableMelds) ? msg.tableMelds : [],
      nextMeldId: 99,
      nextEntrySeq: 999,
      mustUseCard: msg.mustUseCard != null ? msg.mustUseCard : null,
      knownCards: safeKnown,
      matchScores: Array.isArray(msg.matchScores) ? msg.matchScores.slice() : new Array(n).fill(0),
      initialMatchScores: new Array(n).fill(0),
      initialHands: [],
      initialStock: [],
      initialDiscard: [],
      moves: [],
      recentActions: Array.isArray(msg.recentActions) ? msg.recentActions.slice() : [],
      goOutSeat: msg.result ? msg.result.goOutSeat : -1,
      endReason: msg.result ? msg.result.endReason : null,
      result: msg.result || null,
      puzzleId: null,
      cryptoVerified: Boolean(msg.cryptoVerified)
    };
    if (Number.isInteger(msg.seat)) p2pMySeat = msg.seat;
    renderAll();
  }

  function handCountOf(st, s) {
    if (Array.isArray(st.handCounts) && st.handCounts[s] != null) return st.handCounts[s];
    return Array.isArray(st.hands[s]) ? st.hands[s].length : 0;
  }

  function setupP2PTransport(opts) {
    if (!P2P) {
      toast('Online P2P unavailable in offline copy');
      return;
    }
    cleanup({ closeP2P: true });
    p2pRole = opts.role || 'player';
    p2pIsHost = Boolean(opts.isHost);
    p2pSpectatorView = p2pRole === 'spectator';
    appMode = 'p2p';

    p2p = new P2P.PeerTransport({
      mode: opts.transport || 'webrtc',
      roomCode: opts.roomCode,
      isHost: p2pIsHost,
      role: p2pRole,
      onStatus: (status, info) => {
        if (status === 'ready') {
          p2pRoomCode = info;
          updateP2PLobbyInfo();
          if (p2pIsHost) {
            p2pMySeat = 0;
            ensureSeatArrays(prefs.rules.playerCount);
            seatTypes[0] = 'human';
            for (let i = 1; i < seatTypes.length; i++) seatTypes[i] = 'ai';
            startP2PRound();
          }
        } else if (status === 'rejected') {
          toast('Room rejected: ' + info);
        } else if (status === 'error') {
          toast('P2P status: ' + info);
        }
      },
      onPeerJoin: (peerId, role) => {
        if (!p2pIsHost) return;
        if (role === 'spectator') {
          p2p.sendTo(peerId, buildP2PSyncPacket(-1, true));
        } else {
          // Assign first AI slot to joining human player
          let assigned = -1;
          for (let i = 1; i < seatTypes.length; i++) {
            if (seatTypes[i] === 'ai') { assigned = i; break; }
          }
          if (assigned === -1) {
            p2p.sendTo(peerId, { type: '_rejected', reason: 'room_full' });
            return;
          }
          clearReconnectTimerForSeat(assigned);
          seatTypes[assigned] = 'human';
          p2pPeerSeats.set(peerId, assigned);
          if (gameState) gameState = Core.bumpControllerEpoch(gameState);
          p2p.sendTo(peerId, buildP2PSyncPacket(assigned, false));
          broadcastP2PState();
        }
        updateP2PLobbyInfo();
        renderAll();
      },
      onPeerLeave: (peerId, reason) => {
        if (!p2pIsHost) return;
        const seat = p2pPeerSeats.get(peerId);
        if (Number.isInteger(seat)) {
          p2pPeerSeats.delete(peerId);
          clearReconnectTimerForSeat(seat);
          if (reason === 'voluntary') {
            seatTypes[seat] = 'ai';
            if (gameState) gameState = Core.bumpControllerEpoch(gameState);
            broadcastP2PState();
            maybeScheduleAI();
          } else {
            // 90s reconnect window before AI takeover
            const tmr = setTimeout(() => {
              p2pReconnectTimers.delete(seat);
              if (!p2p || !p2pIsHost || appMode !== 'p2p') return;
              seatTypes[seat] = 'ai';
              if (gameState) gameState = Core.bumpControllerEpoch(gameState);
              broadcastP2PState();
              maybeScheduleAI();
            }, P2P.RECONNECT_WINDOW_MS);
            p2pReconnectTimers.set(seat, tmr);
          }
        }
        updateP2PLobbyInfo();
      },
      onMessage: (msg, fromPeer) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'state_sync' && !p2pIsHost) {
          applyRemoteStateSync(msg);
        } else if (msg.type === 'client_action' && p2pIsHost) {
          const seat = p2pPeerSeats.get(fromPeer);
          if (Number.isInteger(seat) && gameState && msg.action && typeof msg.action === 'object') {
            applyAndAdvance(Object.assign({}, msg.action, { seat }), true);
          }
        } else if (msg.type === 'undo_request') {
          if (!Number.isInteger(msg.fromSeat)) return;
          pendingUndoReq = { fromPeer, fromSeat: msg.fromSeat };
          document.getElementById('undoReqDesc').textContent = t('undoRequestDesc', { p: seatName(msg.fromSeat) });
          const dlg = document.getElementById('undoReqDialog');
          if (dlg && !dlg.open) dlg.showModal();
        } else if (msg.type === 'undo_response' && p2pIsHost) {
          const seat = p2pPeerSeats.get(fromPeer);
          if (!Number.isInteger(seat)) return;
          if (msg.accepted) commitUndoOne();
          else toast(t('undoDenied'));
        } else if (msg.type === 'handover_to_ai' && p2pIsHost) {
          const seat = p2pPeerSeats.get(fromPeer);
          if (Number.isInteger(seat)) {
            clearReconnectTimerForSeat(seat);
            seatTypes[seat] = 'ai';
            p2pPeerSeats.delete(fromPeer);
            if (gameState) gameState = Core.bumpControllerEpoch(gameState);
            broadcastP2PState();
            maybeScheduleAI();
          }
        } else if (msg.type === 'request_new_round' && p2pIsHost) {
          if (gameState && gameState.phase === 'over') {
            startP2PRound();
          }
        }
      }
    });
    p2p.start();
  }

  function updateP2PLobbyInfo() {
    const info = document.getElementById('p2pRoomInfo');
    const leaveRow = document.getElementById('p2pLeaveRow');
    if (!info || !leaveRow) return;
    if (!p2p) {
      info.hidden = true;
      leaveRow.hidden = true;
      return;
    }
    info.hidden = false;
    leaveRow.hidden = false;
    const specCount = p2p.spectatorIds ? p2p.spectatorIds.size : 0;
    info.textContent = t('roomLabel') + ': ' + p2pRoomCode + ' · ' + (p2pIsHost ? 'Host' : (p2pSpectatorView ? t('modeSpectate') : 'Seat ' + (p2pMySeat + 1))) + ' · Spectators ' + specCount + '/8';
  }

  // --- Sorting ---
  function sortHandCards(cards) {
    if (sortMode === 'rank') return Core.sortCardsByRank(cards);
    if (sortMode === 'melds' && gameState) {
      const sol = Core.solveBestMelds(cards, gameState.rules, { maxNodes: 200 });
      const grouped = [];
      for (const m of sol.melds) grouped.push(...m.cards);
      grouped.push(...Core.sortCardsBySuit(sol.remaining));
      return grouped;
    }
    return Core.sortCardsBySuit(cards);
  }

  // --- Rendering ---
  function renderAll() {
    if (!gameState) return;
    renderHeaderAndBadges();
    renderOpponents();
    renderDrawArena();
    renderTableMelds();
    renderHand();
    renderActionButtons();
    renderScoreboard();
    renderTracker();
    renderMoveLog();
    renderEval();
    renderResultOverlay();
  }

  function renderHeaderAndBadges() {
    const badge = document.getElementById('modeBadge');
    if (badge) {
      if (p2pSpectatorView) badge.textContent = t('modeSpectate');
      else if (gameState.puzzleId) badge.textContent = t('modePuzzle');
      else if (appMode === 'p2p') badge.textContent = t('modeP2P');
      else if (appMode === 'local') badge.textContent = t('modeLocal');
      else badge.textContent = t('modeSolo');
    }
    const r = gameState.rules;
    const ruleTag = document.getElementById('ruleTag');
    if (ruleTag) {
      const parts = [
        r.playerCount + 'P',
        r.scoringMode === 'face' ? 'Face' : '5/10/15',
        r.targetScore + ''
      ];
      if (r.useJokers) parts.push('+2★');
      if (r.exhaustRule === 'reshuffle') parts.push('↻');
      ruleTag.textContent = parts.join(' · ');
    }
    const cb = document.getElementById('cryptoBadge');
    if (cb) {
      cb.hidden = !gameState.cryptoVerified;
      cb.textContent = t('cryptoVerifiedBadge');
    }
    const hb = document.getElementById('hostAiBadge');
    if (hb) {
      const hasAi = seatTypes.some(x => x === 'ai');
      hb.hidden = !(appMode === 'p2p' && hasAi);
      hb.textContent = t('hostAiBadge');
    }
    const lvSel = document.getElementById('levelSelect');
    if (lvSel) lvSel.hidden = appMode !== 'solo';

    const pzB = document.getElementById('puzzleBanner');
    if (pzB) {
      const pz = gameState.puzzleId ? Core.PUZZLES.find(x => x.id === gameState.puzzleId) : null;
      pzB.hidden = !pz;
      if (pz) {
        const hitPrefix = puzzleHitBest ? t('puzzleBestHit') + ' · ' : '';
        document.getElementById('puzzleTitle').textContent = hitPrefix + t('puzzleBannerPrefix') + ' · ' + t(pz.titleKey) + ' — ' + t(pz.descKey);
      }
    }
    const banner = document.getElementById('turnBanner');
    if (banner) {
      if (gameState.phase === 'over') banner.textContent = t('roundComplete');
      else banner.textContent = t('seatTurn', { p: seatName(gameState.currentPlayer) });
    }
  }

  function renderOpponents() {
    const box = document.getElementById('opponentsRow');
    if (!box) return;
    const viewSeat = activeViewSeat();
    const meldedPts = Core.computeMeldedPoints(gameState);
    box.replaceChildren();
    for (let s = 0; s < gameState.playerCount; s++) {
      if (s === viewSeat) continue;
      const div = document.createElement('div');
      div.className = 'opp-seat' + (gameState.currentPlayer === s && gameState.phase !== 'over' ? ' active-turn' : '');
      const head = document.createElement('div');
      head.className = 'opp-head';
      head.innerHTML = '<span>' + seatName(s) + '</span><span>' + (gameState.matchScores[s] || 0) + '</span>';
      const stats = document.createElement('div');
      stats.className = 'opp-stats';
      stats.innerHTML = '<span>' + t('cardsLeft', { n: handCountOf(gameState, s) }) + '</span><span>+' + meldedPts[s] + '</span>';
      const known = document.createElement('div');
      known.className = 'opp-known';
      const kList = (gameState.knownCards && gameState.knownCards[s]) || [];
      for (const c of kList.slice(0, 6)) {
        const chip = document.createElement('span');
        const st = PC.isJoker(c) ? 3 : PC.suitOf(c);
        chip.className = 'known-chip' + (prefs.fourColor ? (st === 0 ? ' club' : st === 1 ? ' diam' : st === 2 ? ' red' : '') : (st === 1 || st === 2 ? ' red' : ''));
        chip.textContent = PC.cardLabel(c);
        known.appendChild(chip);
      }
      if (kList.length > 6) {
        const more = document.createElement('span');
        more.className = 'known-chip';
        more.textContent = '+' + (kList.length - 6);
        known.appendChild(more);
      }
      div.append(head, stats, known);
      box.appendChild(div);
    }
  }

  function renderDrawArena() {
    const stockBtn = document.getElementById('stockPileBtn');
    const stockCnt = document.getElementById('stockCount');
    const canDraw = isHumanTurn() && gameState.phase === 'draw';
    if (stockCnt) stockCnt.textContent = String(Number.isInteger(gameState.stockCount) ? gameState.stockCount : gameState.stock.length);
    if (stockBtn) {
      stockBtn.disabled = !canDraw;
      stockBtn.classList.toggle('can-draw', canDraw);
    }

    const fan = document.getElementById('discardFan');
    const pill = document.getElementById('fanHintPill');
    if (!fan) return;
    fan.replaceChildren();
    const pile = gameState.discardPile;
    if (pill) pill.textContent = pile.length + '';
    if (pile.length === 0) {
      const emp = document.createElement('span');
      emp.className = 'fan-empty';
      emp.textContent = t('discardEmpty');
      fan.appendChild(emp);
      return;
    }

    const pickableSet = canDraw ? new Set(Core.getPickableDiscardIndices(gameState)) : new Set();
    const btns = [];
    for (let i = 0; i < pile.length; i++) {
      const card = pile[i];
      const isPick = canDraw && pickableSet.has(i);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fan-card-btn ' + (canDraw ? (isPick ? 'pickable' : 'blocked') : '');
      btn.style.zIndex = String(i + 1);
      btn.setAttribute('aria-label', PC.cardLabel(card) + (isPick ? ' (' + (pile.length - i) + ')' : ''));
      btn.innerHTML = PC.renderCardSVG(card, { fourColor: prefs.fourColor, hinted: isPick && hintedCards.includes(card) });
      if (isPick && pile.length - i > 1) {
        const cb = document.createElement('span');
        cb.className = 'fan-cut-badge';
        cb.textContent = '×' + (pile.length - i);
        btn.appendChild(cb);
      }
      if (canDraw) {
        btn.onmouseenter = () => {
          if (!isPick) return;
          for (let j = i; j < btns.length; j++) btns[j].classList.add('in-scoop');
        };
        btn.onmouseleave = () => {
          for (const b of btns) b.classList.remove('in-scoop');
        };
        btn.onclick = () => {
          if (!isPick) {
            toast(t('cannotPickHint', { c: PC.cardLabel(card) }));
            return;
          }
          applyAndAdvance({ type: 'pickupDiscard', seat: gameState.currentPlayer, index: i }, false);
        };
      } else {
        btn.onclick = () => {
          if (gameState.phase === 'over') toast(t('roundComplete'));
          else toast(t('playPhaseHint'));
        };
      }
      btns.push(btn);
      fan.appendChild(btn);
    }
    // Auto-scroll discard fan smoothly to show newest right side
    fan.scrollLeft = fan.scrollWidth;
  }

  function renderTableMelds() {
    const box = document.getElementById('tableMelds');
    const pill = document.getElementById('meldCountPill');
    if (!box) return;
    box.replaceChildren();
    const melds = gameState.tableMelds;
    if (pill) pill.textContent = melds.length ? String(melds.length) : '';
    if (melds.length === 0) {
      const emp = document.createElement('div');
      emp.className = 'melds-empty';
      emp.textContent = t('noMeldsYet');
      box.appendChild(emp);
      return;
    }

    const canLay = isHumanTurn() && gameState.phase === 'play' && selectedCards.length === 1;
    const selCard = canLay ? selectedCards[0] : -1;

    for (const m of melds) {
      const layOpts = canLay ? Core.getLayoffOptions(selCard, m, gameState.rules) : [];
      const isTarget = layOpts.length > 0;
      const wrap = document.createElement(isTarget ? 'button' : 'div');
      if (isTarget) wrap.type = 'button';
      wrap.className = 'meld-group' + (isTarget ? ' layoff-target' : '');

      const row = document.createElement('div');
      row.className = 'meld-cards-row';
      let sumPts = 0;
      for (const e of m.entries) {
        sumPts += e.pts;
        const cell = document.createElement('span');
        cell.className = 'meld-card-cell';
        cell.innerHTML = PC.renderCardSVG(e.card, { fourColor: prefs.fourColor });
        const pip = document.createElement('span');
        pip.className = 'owner-pip s' + e.owner + (e.owner !== m.creator ? ' laid-diff' : '');
        pip.textContent = 'P' + (e.owner + 1);
        cell.appendChild(pip);
        row.appendChild(cell);
      }
      const meta = document.createElement('div');
      meta.className = 'meld-meta';
      meta.innerHTML = '<span>' + (m.kind === 'set' ? 'SET' : 'RUN') + '</span><span>' + sumPts + '</span>';
      wrap.append(row, meta);
      if (isTarget) {
        wrap.onclick = () => {
          applyAndAdvance({
            type: 'layoff',
            seat: gameState.currentPlayer,
            card: selCard,
            meldId: m.id,
            end: layOpts[0].end
          }, false);
        };
      }
      box.appendChild(wrap);
    }
  }

  function renderHand() {
    // Sync #passCurtain.hidden and hide card tracker BEFORE any early return!
    const curtain = document.getElementById('passCurtain');
    const trackerSec = document.querySelector('.panel-tracker');
    if (curtain) curtain.hidden = !passCurtainPending;
    if (trackerSec) trackerSec.style.visibility = passCurtainPending ? 'hidden' : 'visible';

    const handEl = document.getElementById('playerHand');
    const selfMeta = document.getElementById('seatSelf');
    const statusBar = document.getElementById('phaseStatusBar');
    if (!handEl) return;
    handEl.replaceChildren();

    if (passCurtainPending) {
      const nextP = gameState.currentPlayer;
      document.getElementById('curtainTitle').textContent = t('curtainTitle');
      document.getElementById('curtainDesc').textContent = t('curtainDesc', { p: seatName(nextP) });
      if (selfMeta) selfMeta.textContent = '';
      if (statusBar) statusBar.textContent = '';
      return;
    }

    const viewSeat = activeViewSeat();
    const meldedPts = Core.computeMeldedPoints(gameState);
    if (viewSeat < 0) {
      if (selfMeta) selfMeta.textContent = t('modeSpectate');
      if (statusBar) statusBar.textContent = '';
      return;
    }

    const rawHand = gameState.hands[viewSeat] || [];
    const sorted = sortHandCards(rawHand);
    const dw = Core.handDeadwood(rawHand, gameState.rules);
    if (selfMeta) {
      selfMeta.innerHTML = '<span>' + seatName(viewSeat) + ' · ' + t('cardsLeft', { n: rawHand.length }) + '</span>' +
        '<span dir="ltr">' + t('meldedPts') + ': +' + meldedPts[viewSeat] + ' · ' + t('deadwoodPts') + ': -' + dw + '</span>';
    }
    if (statusBar) {
      if (gameState.phase === 'draw' && isHumanTurn()) {
        statusBar.className = 'phase-status-bar';
        statusBar.textContent = t('drawPhaseHint');
      } else if (gameState.mustUseCard !== null && isHumanTurn()) {
        statusBar.className = 'phase-status-bar must-use';
        statusBar.textContent = t('mustUseHint', { c: PC.cardLabel(gameState.mustUseCard) });
      } else if (gameState.phase === 'play' && isHumanTurn()) {
        statusBar.className = 'phase-status-bar';
        if (selectedCards.length === 1) {
          const layable = gameState.tableMelds.some(m => Core.getLayoffOptions(selectedCards[0], m, gameState.rules).length > 0);
          statusBar.textContent = layable
            ? t('layoffTargetHint', { c: PC.cardLabel(selectedCards[0]) })
            : t('selectCardHint');
        } else {
          statusBar.textContent = t('playPhaseHint');
        }
      } else {
        statusBar.className = 'phase-status-bar';
        statusBar.textContent = '';
      }
    }

    for (const c of sorted) {
      const btn = document.createElement('button');
      const isSel = selectedCards.includes(c);
      const isMust = isHumanTurn() && gameState.mustUseCard === c;
      const isHint = hintedCards.includes(c);
      btn.type = 'button';
      btn.className = 'hand-card-btn' + (isSel ? ' selected' : '') + (isMust ? ' must-use' : '') + (isHint ? ' hinted' : '');
      btn.setAttribute('aria-label', PC.cardLabel(c));
      btn.setAttribute('aria-pressed', String(isSel));
      btn.innerHTML = PC.renderCardSVG(c, { fourColor: prefs.fourColor, selected: isSel, hinted: isHint, mustUse: isMust });
      if (isMust) {
        const tag = document.createElement('span');
        tag.className = 'card-tag-top';
        tag.textContent = t('mustUseShort', { c: PC.cardLabel(c) });
        btn.appendChild(tag);
      }
      btn.onclick = () => {
        const idx = selectedCards.indexOf(c);
        if (idx === -1) selectedCards.push(c);
        else selectedCards.splice(idx, 1);
        renderTableMelds();
        renderHand();
        renderActionButtons();
      };
      handEl.appendChild(btn);
    }
  }

  function renderActionButtons() {
    // Always sync shared toolbar buttons BEFORE any early return!
    const canUndo = undoStack.length > 0;
    const canRedo = redoStack.length > 0;
    for (const id of ['undoBtn', 'mUndoBtn']) {
      const el = document.getElementById(id);
      if (el) el.disabled = !canUndo;
    }
    for (const id of ['redoBtn', 'mRedoBtn']) {
      const el = document.getElementById(id);
      if (el) el.disabled = !canRedo;
    }
    const evalBtn = document.getElementById('evalToggleBtn');
    if (evalBtn) evalBtn.setAttribute('aria-pressed', String(evalEnabled));

    const isP2PGuest = appMode === 'p2p' && Boolean(p2p) && !p2pIsHost;
    for (const id of ['newRoundBtn', 'mNewBtn']) {
      const el = document.getElementById(id);
      if (el) el.disabled = isP2PGuest;
    }

    const repPrev = document.getElementById('replayPrevBtn');
    const repNext = document.getElementById('replayNextBtn');
    const repLbl = document.getElementById('replayStepLabel');
    if (repPrev) repPrev.disabled = !canUndo;
    if (repNext) repNext.disabled = !canRedo;
    if (repLbl) repLbl.textContent = undoStack.length + ' / ' + (undoStack.length + redoStack.length);

    if (!gameState) return;

    const myTurn = isHumanTurn();
    const isDraw = myTurn && gameState.phase === 'draw';
    const isPlay = myTurn && gameState.phase === 'play';
    const hasMust = isPlay && gameState.mustUseCard !== null;

    const drawBtn = document.getElementById('drawStockBtn');
    const meldBtn = document.getElementById('meldBtn');
    const layBtn = document.getElementById('layoffBtn');
    const discBtn = document.getElementById('discardBtn');
    const cancelPickBtn = document.getElementById('cancelPickupBtn');
    const hintBtn = document.getElementById('hintBtn');
    const sortBtn = document.getElementById('sortBtn');
    const clearBtn = document.getElementById('clearSelBtn');

    const validMeld = isPlay && selectedCards.length >= 3 && Boolean(Core.analyzeMeld(selectedCards, gameState.rules));
    const validLay = isPlay && selectedCards.length === 1 &&
      gameState.tableMelds.some(m => Core.getLayoffOptions(selectedCards[0], m, gameState.rules).length > 0);
    const validDisc = isPlay && !hasMust && selectedCards.length === 1;

    if (drawBtn) {
      drawBtn.hidden = !isDraw;
      drawBtn.disabled = !isDraw;
      drawBtn.classList.toggle('primary', isDraw);
    }
    if (meldBtn) {
      meldBtn.hidden = !isPlay;
      meldBtn.disabled = !validMeld;
      meldBtn.classList.toggle('primary', validMeld);
    }
    if (layBtn) {
      layBtn.hidden = !isPlay;
      layBtn.disabled = !validLay;
      layBtn.classList.toggle('primary', !validMeld && validLay);
    }
    if (discBtn) {
      discBtn.hidden = !isPlay;
      discBtn.disabled = !validDisc;
      discBtn.classList.toggle('primary', !validMeld && !validLay && validDisc);
    }
    if (cancelPickBtn) {
      cancelPickBtn.hidden = !hasMust;
      cancelPickBtn.disabled = !hasMust;
    }
    if (hintBtn) hintBtn.disabled = !myTurn || !isEvalAllowedForSeat(gameState.currentPlayer);
    if (sortBtn) sortBtn.textContent = sortMode === 'suit' ? t('sortSuit') : sortMode === 'rank' ? t('sortRank') : t('sortMelds');
    if (clearBtn) clearBtn.disabled = selectedCards.length === 0;
  }

  function renderScoreboard() {
    const grid = document.getElementById('scoreboardGrid');
    const bar = document.getElementById('matchTargetBar');
    const note = document.getElementById('scoreScopeNote');
    if (!grid) return;
    grid.replaceChildren();
    for (let s = 0; s < gameState.playerCount; s++) {
      const cell = document.createElement('div');
      cell.className = 'score-cell' + (gameState.currentPlayer === s && gameState.phase !== 'over' ? ' active' : '');
      cell.innerHTML = '<span>' + seatName(s) + '</span><strong>' + (gameState.matchScores[s] || 0) + '</strong>';
      grid.appendChild(cell);
    }
    const bucket = appMode === 'solo' ? savedScores.solo : savedScores.multi;
    if (bar) {
      bar.textContent = t('ruleTargetScore') + ': ' + gameState.rules.targetScore + ' · R' + gameState.roundNumber + ' · W ' + bucket.wins + '/' + bucket.rounds;
    }
    if (note) note.textContent = appMode === 'solo' ? t('scopeSolo') : t('scopeMulti');
  }

  function renderTracker() {
    const mx = document.getElementById('deckMatrix');
    const sum = document.getElementById('trackerSummary');
    const list = document.getElementById('playerFlowList');
    if (!mx || !list) return;
    mx.replaceChildren();
    list.replaceChildren();

    const viewSeat = activeViewSeat();
    const status = new Map(); // cardId -> { cls, badge }
    for (const m of gameState.tableMelds) {
      for (const e of m.entries) status.set(e.card, { cls: 'melded', badge: 'P' + (e.owner + 1) });
    }
    for (const c of gameState.discardPile) status.set(c, { cls: 'discard', badge: '' });
    if (viewSeat >= 0) {
      for (const c of (gameState.hands[viewSeat] || [])) status.set(c, { cls: 'mine', badge: '' });
    }
    for (let s = 0; s < gameState.playerCount; s++) {
      if (s === viewSeat) continue;
      for (const c of (gameState.knownCards[s] || [])) status.set(c, { cls: 'opp-picked', badge: 'P' + (s + 1) });
    }

    const suits = [3, 2, 1, 0]; // ♠ ♥ ♦ ♣
    for (const st of suits) {
      const row = document.createElement('div');
      row.className = 'mx-row';
      const head = document.createElement('span');
      head.className = 'mx-suit' + (prefs.fourColor ? (st === 0 ? ' club' : st === 1 ? ' diam' : st === 2 ? ' red' : '') : (st === 1 || st === 2 ? ' red' : ''));
      head.textContent = PC.SUIT_SYMBOLS[st];
      row.appendChild(head);
      for (let f = 0; f < 13; f++) {
        const cid = PC.makeCard(st, f);
        const info = status.get(cid);
        const cell = document.createElement('span');
        cell.className = 'mx-cell' + (info ? ' ' + info.cls : '');
        cell.textContent = PC.FACE_LABELS[f];
        if (info && info.badge) cell.title = info.badge;
        row.appendChild(cell);
      }
      mx.appendChild(row);
    }

    if (gameState.rules.useJokers) {
      const jr = document.createElement('div');
      jr.className = 'mx-joker-row';
      for (const jk of [52, 53]) {
        const info = status.get(jk);
        const cell = document.createElement('span');
        cell.className = 'mx-cell' + (info ? ' ' + info.cls : '');
        cell.textContent = jk === 52 ? 'JB ★' : 'JR ★';
        jr.appendChild(cell);
      }
      mx.appendChild(jr);
    }

    const total = Core.deckSizeOf(gameState.rules);
    if (sum) sum.textContent = (total - status.size) + '/' + total + ' ' + t('trackerLegendUnseen');

    let anyKnown = false;
    for (let s = 0; s < gameState.playerCount; s++) {
      if (s === viewSeat) continue;
      const kList = gameState.knownCards[s] || [];
      if (!kList.length) continue;
      anyKnown = true;
      const row = document.createElement('div');
      row.className = 'flow-row';
      const label = document.createElement('strong');
      label.textContent = seatName(s) + ':';
      row.appendChild(label);
      for (const c of kList) {
        const chip = document.createElement('span');
        const st = PC.isJoker(c) ? 3 : PC.suitOf(c);
        chip.className = 'known-chip' + (st === 1 || st === 2 ? ' red' : '');
        chip.textContent = PC.cardLabel(c);
        row.appendChild(chip);
      }
      list.appendChild(row);
    }
    if (!anyKnown) {
      const emp = document.createElement('div');
      emp.className = 'eval-empty';
      emp.textContent = t('trackerNoPickups');
      list.appendChild(emp);
    }
  }

  function renderMoveLog() {
    const log = document.getElementById('moveLog');
    if (!log) return;
    log.replaceChildren();
    const moves = gameState.moves || [];
    for (const mv of moves.slice(-60)) {
      const li = document.createElement('li');
      const pfx = seatName(mv.seat) + ' · ';
      if (mv.type === 'drawStock') li.textContent = pfx + t('stockLabel');
      else if (mv.type === 'pickupDiscard') li.textContent = pfx + t('pickedBadge') + ' ' + PC.cardLabel(mv.targetCard) + ' (×' + mv.cards.length + ')';
      else if (mv.type === 'meld') li.textContent = pfx + t('meldBtn') + ' ' + mv.cards.map(PC.cardLabel).join(' ') + ' (+' + mv.pts + ')';
      else if (mv.type === 'layoff') li.textContent = pfx + t('layoffBtn') + ' ' + PC.cardLabel(mv.card) + ' → M' + mv.meldId + ' (+' + mv.pts + ')';
      else if (mv.type === 'discard') li.textContent = pfx + t('discardBtn') + ' ' + PC.cardLabel(mv.card);
      log.appendChild(li);
    }
  }

  function renderEval() {
    const body = document.getElementById('evalBody');
    const tag = document.getElementById('evalStatusTag');
    const mBar = document.getElementById('mobileEvalBar');
    if (!body || !tag) return;

    const viewSeat = activeViewSeat();
    const allowed = viewSeat >= 0 && isEvalAllowedForSeat(viewSeat);
    const isOn = evalEnabled && allowed;
    tag.textContent = isOn ? t('evalOn') : t('evalOff');
    tag.className = 'status-pill' + (isOn ? ' on' : '');
    tag.setAttribute('aria-pressed', String(isOn));
    tag.title = t('evalBtn');

    if (!evalEnabled || !allowed || gameState.phase === 'over' || passCurtainPending) {
      body.innerHTML = '<p class="eval-empty">' + t('evalPrompt') + '</p>';
      if (mBar) mBar.hidden = true;
      return;
    }

    const vis = Core.buildVisibleState(gameState, viewSeat);
    const ev = AI.evaluatePosition(vis, prefs.level || 4);
    if (!ev) return;

    let bestText = '';
    if (ev.phase === 'draw') {
      bestText = ev.best.kind === 'drawStock'
        ? t('evalDrawStock') + ' (' + ev.best.score + ')'
        : t('evalPickupFrom', { c: PC.cardLabel(ev.best.targetCard), n: ev.best.pickedCount }) + ' (' + ev.best.score + ')';
    } else if (ev.best) {
      if (ev.best.type === 'meld') bestText = t('meldBtn') + ' ' + ev.best.cards.map(PC.cardLabel).join(' ');
      else if (ev.best.type === 'layoff') bestText = t('layoffBtn') + ' ' + PC.cardLabel(ev.best.card);
      else if (ev.best.type === 'discard') bestText = t('discardBtn') + ' ' + PC.cardLabel(ev.best.card);
    }

    if (mBar) {
      mBar.hidden = false;
      mBar.textContent = '◎ ' + bestText;
    }

    const kpis = '<div class="eval-kpis">' +
      '<div class="eval-kpi"><small>' + t('evalWinEst') + '</small><strong>' + ev.winPct + '%</strong></div>' +
      '<div class="eval-kpi"><small>' + t('evalDeadwood') + '</small><strong>-' + ev.deadwood + '</strong></div>' +
      '</div>';

    let html = kpis + '<div class="eval-list"><div class="eval-item best"><span>' + t('evalBest') + '</span><span>' + bestText + '</span></div>';
    if (ev.phase === 'draw') {
      for (const opt of ev.options) {
        const lbl = opt.kind === 'drawStock'
          ? t('evalDrawStock')
          : t('evalPickupFrom', { c: PC.cardLabel(opt.targetCard), n: opt.pickedCount });
        html += '<div class="eval-item"><span>' + lbl + '</span><span dir="ltr">' + (opt.score >= 0 ? '+' : '') + opt.score + '</span></div>';
      }
    } else {
      if (ev.layoffs && ev.layoffs.length > 0) {
        html += '<div class="eval-item"><span><strong>' + t('evalLayoffsHint') + '</strong></span><span>+' + ev.layoffs[0].pts + '</span></div>';
        for (const lo of ev.layoffs.slice(0, 3)) {
          html += '<div class="eval-item"><span>' + PC.cardLabel(lo.card) + ' → M' + lo.meldId + '</span><span>+' + lo.pts + '</span></div>';
        }
      }
      if (ev.discards && ev.discards.length > 0) {
        html += '<div class="eval-item"><span><strong>' + t('evalSafeDiscards') + '</strong></span><span>EV</span></div>';
        for (const d of ev.discards.slice(0, 4)) {
          const warn = d.feedsTable > 0 ? ' <span class="eval-warn">' + t('evalFeedsWarn', { n: d.feedsTable }) + '</span>' : '';
          html += '<div class="eval-item"><span>' + PC.cardLabel(d.card) + warn + '</span><span dir="ltr">' + d.score + '</span></div>';
        }
      }
    }
    html += '</div>';
    body.innerHTML = html;
  }

  function renderResultOverlay() {
    const ov = document.getElementById('roundResult');
    if (!ov) return;
    if (gameState.phase !== 'over' || roundResultDismissed) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    const res = gameState.result;
    const head = document.getElementById('resultHeadline');
    const sub = document.getElementById('resultSub');
    const cr = document.getElementById('resultCrypto');
    const sc = document.getElementById('resultScores');
    const nextBtn = document.getElementById('resultNextBtn');

    const nextPz = nextPuzzleAfter(gameState.puzzleId);
    if (res.matchWinner >= 0) {
      head.textContent = t('matchChampion', { p: seatName(res.matchWinner), t: gameState.rules.targetScore });
      if (nextBtn) nextBtn.textContent = nextPz ? t('nextPuzzle') : t('newMatch');
    } else {
      head.textContent = t('roundComplete');
      if (nextBtn) nextBtn.textContent = nextPz ? t('nextPuzzle') : t('nextRound');
    }
    sub.textContent = res.endReason === 'go_out' && res.goOutSeat >= 0
      ? t('goOutEnd', { p: seatName(res.goOutSeat) })
      : t('stockEmptyEnd');

    if (cr) {
      cr.hidden = !gameState.cryptoVerified;
      cr.textContent = '✓ ' + t('cryptoVerifiedBadge');
    }

    let html = '<div class="res-row head"><span></span><span>' + t('meldedPts') + '</span><span>' + t('deadwoodPts') + '</span><span>' + t('deltaPts') + '</span><span>' + t('totalPts') + '</span></div>';
    const topDelta = Math.max(...res.roundDelta);
    for (let s = 0; s < gameState.playerCount; s++) {
      const cls = res.roundDelta[s] === topDelta ? 'res-row winner' : 'res-row';
      const d = res.roundDelta[s];
      html += '<div class="' + cls + '"><span>' + seatName(s) + '</span>' +
        '<span>+' + res.meldedPoints[s] + '</span>' +
        '<span>-' + res.deadwoodPoints[s] + '</span>' +
        '<span>' + (d >= 0 ? '+' : '') + d + '</span>' +
        '<strong>' + res.matchScoresAfter[s] + '</strong></div>';
    }
    sc.innerHTML = html;
  }

  // --- Tabs ---
  function switchMobileTab(tab) {
    currentTab = tab;
    const ws = document.querySelector('.workspace');
    if (ws) ws.setAttribute('data-tab', tab);
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === tab);
    }
  }

  function switchSideTab(tab) {
    sideTab = tab;
    const aside = document.getElementById('paneSide');
    if (aside) aside.setAttribute('data-side-tab', tab);
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      const act = btn.dataset.sideTarget === tab;
      btn.classList.toggle('active', act);
      btn.setAttribute('aria-selected', String(act));
    }
  }

  function toggleEval() {
    const viewSeat = activeViewSeat();
    if (!isEvalAllowedForSeat(viewSeat)) {
      toast(t('assistOff'));
      return;
    }
    evalEnabled = !evalEnabled;
    if (evalEnabled) {
      if (window.innerWidth <= 959) switchMobileTab('eval');
      else switchSideTab('eval');
    }
    renderAll();
  }

  // --- Hint ---
  function triggerHint() {
    if (!isHumanTurn()) {
      toast(t('seatTurn', { p: seatName(gameState.currentPlayer) }));
      return;
    }
    const vis = Core.buildVisibleState(gameState, gameState.currentPlayer);
    const ev = AI.evaluatePosition(vis, prefs.level || 4);
    if (!ev || !ev.best) return;
    if (ev.phase === 'draw') {
      if (ev.best.kind === 'drawStock') {
        hintedCards = [];
        toast('◎ ' + t('evalDrawStock'));
      } else {
        hintedCards = [ev.best.targetCard];
        toast('◎ ' + t('evalPickupFrom', { c: PC.cardLabel(ev.best.targetCard), n: ev.best.pickedCount }));
      }
    } else if (ev.best.type === 'meld') {
      hintedCards = ev.best.cards.slice();
      selectedCards = ev.best.cards.slice();
      toast('◎ ' + t('meldBtn') + ': ' + ev.best.cards.map(PC.cardLabel).join(' '));
    } else if (ev.best.type === 'layoff') {
      hintedCards = [ev.best.card];
      selectedCards = [ev.best.card];
      toast('◎ ' + t('layoffBtn') + ': ' + PC.cardLabel(ev.best.card));
    } else if (ev.best.type === 'discard') {
      hintedCards = [ev.best.card];
      selectedCards = [ev.best.card];
      toast('◎ ' + t('discardBtn') + ': ' + PC.cardLabel(ev.best.card));
    }
    renderAll();
  }

  // --- Mode Dialog ---
  function renderSeatConfigUI() {
    const box = document.getElementById('seatConfigBox');
    const pcSel = document.getElementById('playerCountSelect');
    if (!box || !pcSel) return;
    const n = Number(pcSel.value) || 4;
    ensureSeatArrays(n);
    box.replaceChildren();
    for (let i = 0; i < n; i++) {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('span');
      lbl.textContent = t('playerShort', { n: i + 1 });

      const typeSel = document.createElement('select');
      typeSel.className = 'ctrl-select';
      typeSel.innerHTML = '<option value="human">' + t('seatHuman') + '</option><option value="ai">' + t('seatAi') + '</option>';
      typeSel.value = seatTypes[i];
      typeSel.onchange = () => { seatTypes[i] = typeSel.value; };

      const lvSel = document.createElement('select');
      lvSel.className = 'ctrl-select';
      for (let lv = 1; lv <= 6; lv++) {
        const o = document.createElement('option');
        o.value = String(lv);
        o.textContent = 'Lv.' + lv;
        lvSel.appendChild(o);
      }
      lvSel.value = String(seatLevels[i]);
      lvSel.onchange = () => { seatLevels[i] = Number(lvSel.value) || 4; };

      row.append(lbl, typeSel, lvSel);
      box.appendChild(row);
    }
  }

  function syncModeDialogFromPrefs() {
    for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) {
      b.classList.toggle('active', b.dataset.mode === appMode);
    }
    const p2pBox = document.getElementById('p2pLobbyBox');
    if (p2pBox) p2pBox.hidden = appMode !== 'p2p';
    const r = prefs.rules;
    document.getElementById('playerCountSelect').value = String(r.playerCount);
    document.getElementById('assistPolicySelect').value = prefs.assistPolicy || 'all';
    document.getElementById('rScoring').value = r.scoringMode;
    document.getElementById('rTargetScore').value = String(r.targetScore);
    document.getElementById('rExhaust').value = r.exhaustRule;
    document.getElementById('rAceLowOne').checked = Boolean(r.aceLowAsOne);
    document.getElementById('rAceHighLow').checked = Boolean(r.aceHighLow);
    document.getElementById('rJokers').checked = Boolean(r.useJokers);
    document.getElementById('rMustDiscard').checked = Boolean(r.mustDiscardLast);
    renderSeatConfigUI();
    updateP2PLobbyInfo();
  }

  // --- Share Dialog + QR <svg> ---
  function buildShareUrl() {
    const base = location.origin + location.pathname;
    if (appMode === 'p2p' && p2pRoomCode) {
      return base + '?room=' + encodeURIComponent(p2pRoomCode) + '&lang=' + encodeURIComponent(lang);
    }
    if (gameState && gameState.puzzleId) {
      return base + '?lang=' + encodeURIComponent(lang) + '#puzzle=' + encodeURIComponent(gameState.puzzleId);
    }
    const r = gameState ? gameState.rules : prefs.rules;
    const hash = 'rules=' + encodeURIComponent(JSON.stringify(r));
    return base + '?lang=' + encodeURIComponent(lang) + '#' + hash;
  }

  function openShareDialog() {
    const dlg = document.getElementById('shareDialog');
    const url = buildShareUrl();
    document.getElementById('shareUrlInput').value = url;
    document.getElementById('shareDesc').textContent = (appMode === 'p2p' && p2pRoomCode)
      ? t('roomShareDesc', { r: p2pRoomCode })
      : t('shareDesc');

    const qrBox = document.getElementById('shareQrBox');
    qrBox.replaceChildren();
    if (typeof window.QrEncode === 'function') {
      try {
        const qr = window.QrEncode(url, 'M');
        qrBox.innerHTML = qr.toSvg({ pixelSize: 180, margin: 2 });
      } catch (err) {
        qrBox.textContent = url;
      }
    } else {
      qrBox.textContent = url;
    }

    const natBtn = document.getElementById('shareNativeBtn');
    if (natBtn) natBtn.hidden = !(typeof navigator.share === 'function');
    dlg.showModal();
  }

  // --- Record IO Dialog (#ioDialog) ---
  function openIODialog() {
    const dlg = document.getElementById('ioDialog');
    const includeProof = p2pProofBundle && gameState && gameState.phase === 'over';
    document.getElementById('ioTextarea').value = gameState ? Core.exportRecord(gameState, includeProof ? { cryptoProof: p2pProofBundle } : undefined) : '';
    document.getElementById('ioStatus').textContent = '';
    dlg.showModal();
  }

  // --- Puzzles Dialog ---
  function openPuzzleDialog() {
    const dlg = document.getElementById('puzzleDialog');
    const list = document.getElementById('puzzleList');
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const row = document.createElement('div');
      row.className = 'puzzle-row';
      const meta = document.createElement('div');
      meta.innerHTML = '<strong>' + t(pz.titleKey) + '</strong><small>' + t(pz.descKey) + '</small>';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'act-btn primary';
      btn.textContent = t('playPuzzle');
      btn.onclick = () => {
        dlg.close();
        appMode = 'solo';
        startNewRound({ puzzleDeal: pz.deal, keepMatch: false });
        switchMobileTab('table');
      };
      row.append(meta, btn);
      list.appendChild(row);
    }
    dlg.showModal();
  }

  // --- Wire Events ---
  function bindEvents() {
    // Dialog close buttons
    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.onclick = () => document.getElementById(btn.dataset.close)?.close();
    }

    // Top bar
    document.getElementById('shareBtn').onclick = openShareDialog;
    document.getElementById('help').onclick = () => document.getElementById('helpDialog').showModal();

    // Table actions
    document.getElementById('stockPileBtn').onclick = () => {
      if (isHumanTurn() && gameState.phase === 'draw') {
        applyAndAdvance({ type: 'drawStock', seat: gameState.currentPlayer }, false);
      } else {
        toast(t('playPhaseHint'));
      }
    };
    document.getElementById('drawStockBtn').onclick = () => {
      if (isHumanTurn() && gameState.phase === 'draw') {
        applyAndAdvance({ type: 'drawStock', seat: gameState.currentPlayer }, false);
      }
    };
    document.getElementById('meldBtn').onclick = () => {
      if (!isHumanTurn() || gameState.phase !== 'play') return;
      if (selectedCards.length < 3) {
        toast(t('invalidMeldHint'));
        return;
      }
      applyAndAdvance({ type: 'meld', seat: gameState.currentPlayer, cards: selectedCards.slice() }, false);
    };
    document.getElementById('layoffBtn').onclick = () => {
      if (!isHumanTurn() || gameState.phase !== 'play' || selectedCards.length !== 1) return;
      const card = selectedCards[0];
      for (const m of gameState.tableMelds) {
        const opts = Core.getLayoffOptions(card, m, gameState.rules);
        if (opts.length > 0) {
          opts.sort((a, b) => b.pts - a.pts);
          applyAndAdvance({ type: 'layoff', seat: gameState.currentPlayer, card, meldId: m.id, end: opts[0].end }, false);
          return;
        }
      }
      toast(t('noLayoffHint', { c: PC.cardLabel(card) }));
    };
    document.getElementById('discardBtn').onclick = () => {
      if (!isHumanTurn() || gameState.phase !== 'play' || selectedCards.length !== 1) return;
      applyAndAdvance({ type: 'discard', seat: gameState.currentPlayer, card: selectedCards[0] }, false);
    };
    document.getElementById('cancelPickupBtn').onclick = () => {
      if (gameState.mustUseCard !== null && undoStack.length > 0) commitUndoOne();
    };
    document.getElementById('hintBtn').onclick = triggerHint;
    document.getElementById('sortBtn').onclick = () => {
      sortMode = sortMode === 'suit' ? 'rank' : sortMode === 'rank' ? 'melds' : 'suit';
      prefs.sortMode = sortMode;
      savePrefs();
      renderHand();
      renderActionButtons();
    };
    document.getElementById('clearSelBtn').onclick = () => {
      selectedCards = [];
      hintedCards = [];
      renderTableMelds();
      renderHand();
      renderActionButtons();
    };
    document.getElementById('puzzleHintBtn').onclick = () => {
      const pz = gameState.puzzleId ? Core.PUZZLES.find(x => x.id === gameState.puzzleId) : null;
      if (pz) toast(t(pz.hintKey));
    };

    // Result overlay
    const resultCloseEl = document.getElementById('resultCloseBtn');
    if (resultCloseEl) {
      resultCloseEl.onclick = () => {
        roundResultDismissed = true;
        renderResultOverlay();
      };
    }
    document.getElementById('resultNextBtn').onclick = () => {
      const nextPz = nextPuzzleAfter(gameState.puzzleId);
      if (nextPz) {
        appMode = 'solo';
        startNewRound({ puzzleDeal: nextPz.deal, keepMatch: false });
        return;
      }
      const matchEnded = gameState.result && gameState.result.matchWinner >= 0;
      if (appMode === 'p2p' && p2p) {
        if (p2pIsHost) startP2PRound();
        else {
          p2p.sendTo(p2p.hostPeerId, { type: 'request_new_round' });
          toast(t('p2pNextRequested'));
        }
        return;
      }
      startNewRound({ keepMatch: !matchEnded && !gameState.puzzleId });
    };
    document.getElementById('resultReplayBtn').onclick = () => {
      roundResultDismissed = true;
      renderResultOverlay();
      if (window.innerWidth <= 959) switchMobileTab('record');
      else switchSideTab('record');
    };
    document.getElementById('resultShareBtn').onclick = openShareDialog;

    // Replay stepper in Record panel
    const repPrevBtn = document.getElementById('replayPrevBtn');
    const repNextBtn = document.getElementById('replayNextBtn');
    if (repPrevBtn) repPrevBtn.onclick = () => { if (undoStack.length > 0) commitUndoOne(); };
    if (repNextBtn) repNextBtn.onclick = performRedo;

    // Confirmation modal OK
    const confirmOkBtn = document.getElementById('confirmOkBtn');
    if (confirmOkBtn) {
      confirmOkBtn.onclick = () => {
        document.getElementById('confirmDialog')?.close();
        const fn = pendingConfirmFn;
        pendingConfirmFn = null;
        if (typeof fn === 'function') fn();
      };
    }

    // Desktop & Mobile toolbar controls
    for (const id of ['undoBtn', 'mUndoBtn']) {
      const el = document.getElementById(id);
      if (el) el.onclick = performUndo;
    }
    for (const id of ['redoBtn', 'mRedoBtn']) {
      const el = document.getElementById(id);
      if (el) el.onclick = performRedo;
    }
    const evalToggleEl = document.getElementById('evalToggleBtn');
    if (evalToggleEl) evalToggleEl.onclick = toggleEval;
    const evalStatusTagEl = document.getElementById('evalStatusTag');
    if (evalStatusTagEl) evalStatusTagEl.onclick = toggleEval;
    for (const id of ['newRoundBtn', 'mNewBtn']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.onclick = () => {
        if (appMode === 'p2p' && p2p && !p2pIsHost) {
          toast(t('p2pHostOnlyNew'));
          return;
        }
        const doNew = () => {
          if (appMode === 'p2p' && p2pIsHost) startP2PRound();
          else startNewRound({ keepMatch: false });
        };
        const hasProgress = gameState && gameState.phase !== 'over' &&
          (gameState.moves.length > 0 || gameState.matchScores.some(v => v !== 0));
        if (hasProgress) openConfirmDialog(t('confirmNewTitle'), t('confirmNewDesc'), doNew);
        else doNew();
      };
    }
    for (const id of ['modeBtn', 'mModeBtn']) {
      const el = document.getElementById(id);
      if (el) el.onclick = () => {
        syncModeDialogFromPrefs();
        document.getElementById('modeDialog').showModal();
      };
    }

    // Score reset (with confirmation when scores exist)
    document.getElementById('resetScoreBtn').onclick = () => {
      const bucket = appMode === 'solo' ? savedScores.solo : savedScores.multi;
      const hasScores = bucket.rounds > 0 || (gameState && gameState.matchScores.some(v => v !== 0));
      const doReset = () => {
        bucket.rounds = 0; bucket.wins = 0; bucket.bestRound = 0; bucket.totalNet = 0;
        saveScores();
        matchScoresCarry = null;
        roundNumberCarry = 1;
        if (gameState) gameState.matchScores = new Array(gameState.playerCount).fill(0);
        renderScoreboard();
        toast(t('scoreResetDone'));
      };
      if (hasScores) openConfirmDialog(t('confirmResetTitle'), t('confirmResetDesc'), doReset);
      else doReset();
    };

    // Side tabs & mobile tabs
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      btn.onclick = () => switchSideTab(btn.dataset.sideTarget);
    }
    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.onclick = () => switchMobileTab(btn.dataset.tabTarget);
    }

    // Record IO & Puzzles
    document.getElementById('ioBtn').onclick = openIODialog;
    document.getElementById('puzzleBtn').onclick = openPuzzleDialog;
    document.getElementById('ioCopyBtn').onclick = async () => {
      const txt = document.getElementById('ioTextarea').value;
      try { await copyWithFallback(txt); toast(t('copied')); }
      catch { document.getElementById('ioTextarea').select(); toast(t('copyFailed')); }
    };
    document.getElementById('ioDownloadBtn').onclick = () => {
      const txt = document.getElementById('ioTextarea').value;
      const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', blobUrl);
      a.download = 'rummy-500-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    };
    document.getElementById('ioImportBtn').onclick = () => {
      const txt = document.getElementById('ioTextarea').value;
      const parsed = Core.importRecord(txt);
      const stEl = document.getElementById('ioStatus');
      if (!parsed.ok) {
        stEl.textContent = t('recordError') + ' (' + parsed.error + ')';
        return;
      }
      prefs.rules = Core.normalizeRules(parsed.state.rules);
      savePrefs();
      startNewRound({ restoredState: parsed.state, history: parsed.history });
      stEl.textContent = t('recordLoaded');
      toast(t('recordLoaded'));
      document.getElementById('ioDialog').close();
    };

    // Pass-and-play curtain reveal
    document.getElementById('curtainRevealBtn').onclick = () => {
      passCurtainPending = false;
      renderAll();
    };

    // Undo consent modal
    document.getElementById('undoAcceptBtn').onclick = () => {
      document.getElementById('undoReqDialog').close();
      if (pendingUndoReq && pendingUndoReq.fromPeer && p2p) {
        p2p.sendTo(pendingUndoReq.fromPeer, { type: 'undo_response', accepted: true });
      }
      commitUndoOne();
      pendingUndoReq = null;
    };
    document.getElementById('undoDeclineBtn').onclick = () => {
      document.getElementById('undoReqDialog').close();
      if (pendingUndoReq && pendingUndoReq.fromPeer && p2p) {
        p2p.sendTo(pendingUndoReq.fromPeer, { type: 'undo_response', accepted: false });
      }
      toast(t('undoDenied'));
      pendingUndoReq = null;
    };

    // Mode dialog interactive controls
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.onclick = () => {
        appMode = btn.dataset.mode;
        // Switching Solo -> Pass & Play automatically populates human seats!
        if (appMode === 'local') {
          const n = Number(document.getElementById('playerCountSelect').value) || 4;
          seatTypes = Array.from({ length: n }, (_, i) => i < 2 ? 'human' : 'ai');
        }
        syncModeDialogFromPrefs();
      };
    }
    document.getElementById('playerCountSelect').onchange = renderSeatConfigUI;

    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.onclick = () => {
        const preset = Core.RULE_PRESETS[btn.dataset.preset];
        if (!preset) return;
        for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) b.classList.toggle('active', b === btn);
        document.getElementById('playerCountSelect').value = String(preset.playerCount);
        document.getElementById('rScoring').value = preset.scoringMode;
        document.getElementById('rTargetScore').value = String(preset.targetScore);
        document.getElementById('rExhaust').value = preset.exhaustRule;
        document.getElementById('rAceLowOne').checked = preset.aceLowAsOne;
        document.getElementById('rAceHighLow').checked = preset.aceHighLow;
        document.getElementById('rJokers').checked = preset.useJokers;
        document.getElementById('rMustDiscard').checked = preset.mustDiscardLast;
        renderSeatConfigUI();
      };
    }

    document.getElementById('applyModeBtn').onclick = () => {
      prefs.rules = Core.normalizeRules({
        playerCount: Number(document.getElementById('playerCountSelect').value),
        scoringMode: document.getElementById('rScoring').value,
        targetScore: Number(document.getElementById('rTargetScore').value),
        exhaustRule: document.getElementById('rExhaust').value,
        aceLowAsOne: document.getElementById('rAceLowOne').checked,
        aceHighLow: document.getElementById('rAceHighLow').checked,
        useJokers: document.getElementById('rJokers').checked,
        mustDiscardLast: document.getElementById('rMustDiscard').checked
      });
      prefs.assistPolicy = document.getElementById('assistPolicySelect').value;
      savePrefs();
      applyAppearance();
      document.getElementById('modeDialog').close();
      if (appMode !== 'p2p') {
        const wasP2P = Boolean(p2p);
        cleanup({ closeP2P: true });
        if (wasP2P && appMode === 'solo') resetRemoteSeatsToAi();
        startNewRound({ rules: prefs.rules, keepMatch: false });
      }
    };

    // P2P Lobby buttons
    document.getElementById('createRoomBtn').onclick = () => {
      const code = P2P ? P2P.genRoomCode() : 'DEMO';
      const transport = document.getElementById('p2pTransportSelect').value;
      prefs.rules = Core.normalizeRules({
        playerCount: Number(document.getElementById('playerCountSelect').value),
        scoringMode: document.getElementById('rScoring').value,
        targetScore: Number(document.getElementById('rTargetScore').value),
        exhaustRule: document.getElementById('rExhaust').value,
        aceLowAsOne: document.getElementById('rAceLowOne').checked,
        aceHighLow: document.getElementById('rAceHighLow').checked,
        useJokers: document.getElementById('rJokers').checked,
        mustDiscardLast: document.getElementById('rMustDiscard').checked
      });
      savePrefs();
      setupP2PTransport({ isHost: true, role: 'player', roomCode: code, transport });
      toast(t('roomLabel') + ' ' + code);
    };
    document.getElementById('joinRoomBtn').onclick = () => {
      const code = P2P ? P2P.normalizeRoomCode(document.getElementById('joinRoomInput').value) : '';
      if (code.length !== 4) { toast('Enter 4-char room code'); return; }
      const transport = document.getElementById('p2pTransportSelect').value;
      setupP2PTransport({ isHost: false, role: 'player', roomCode: code, transport });
    };
    document.getElementById('spectateBtn').onclick = () => {
      const code = P2P ? P2P.normalizeRoomCode(document.getElementById('joinRoomInput').value) : '';
      if (code.length !== 4) { toast('Enter 4-char room code'); return; }
      const transport = document.getElementById('p2pTransportSelect').value;
      setupP2PTransport({ isHost: false, role: 'spectator', roomCode: code, transport });
    };
    document.getElementById('leaveToAiBtn').onclick = () => {
      if (p2p && !p2pIsHost) {
        p2p.sendTo(p2p.hostPeerId, { type: 'handover_to_ai' });
      }
      cleanup({ closeP2P: true, leaveVoluntarily: true });
      appMode = 'solo';
      resetRemoteSeatsToAi();
      startNewRound({ keepMatch: false });
      updateP2PLobbyInfo();
    };
    document.getElementById('disconnectBtn').onclick = () => {
      cleanup({ closeP2P: true });
      appMode = 'solo';
      resetRemoteSeatsToAi();
      startNewRound({ keepMatch: false });
      updateP2PLobbyInfo();
    };

    // Share dialog actions
    document.getElementById('shareCopyLinkBtn').onclick = async () => {
      const url = document.getElementById('shareUrlInput').value;
      try { await copyWithFallback(url); toast(t('copied')); }
      catch { document.getElementById('shareUrlInput').select(); toast(t('copyFailed')); }
    };
    document.getElementById('shareCopyRecordBtn').onclick = async () => {
      if (!gameState) return;
      const rec = Core.exportRecord(gameState);
      try { await copyWithFallback(rec); toast(t('copied')); }
      catch { toast(t('copyFailed')); }
    };
    document.getElementById('shareNativeBtn').onclick = async () => {
      try {
        await navigator.share({ title: t('appTitle'), url: document.getElementById('shareUrlInput').value });
      } catch { /* cancelled */ }
    };

    // Help appearance sync (single source of truth in Help dialog)
    const helpFelt = document.getElementById('helpFeltSelect');
    if (helpFelt) {
      helpFelt.onchange = ev => {
        prefs.felt = ev.target.value;
        savePrefs();
        applyAppearance();
      };
    }
    const helpSp = document.getElementById('helpAiSpeedSelect');
    if (helpSp) {
      helpSp.onchange = ev => {
        prefs.aiSpeed = ev.target.value;
        savePrefs();
      };
    }
    const feltArea = document.querySelector('.table-felt');
    if (feltArea) {
      feltArea.addEventListener('click', ev => {
        if (ev.target.closest('button, a, select, input, .player-hand, .round-result')) return;
        flushPendingPacing();
      });
    }
    const helpFC = document.getElementById('helpFourColor');
    if (helpFC) {
      helpFC.onchange = ev => {
        prefs.fourColor = ev.target.checked;
        savePrefs();
        applyAppearance();
        renderAll();
      };
    }
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.onclick = () => {
        prefs.shellTheme = btn.dataset.swatch || 'warm';
        savePrefs();
        applyShellTheme();
      };
    });
    const helpShellColor = document.getElementById('helpShellColor');
    if (helpShellColor) {
      helpShellColor.oninput = ev => {
        prefs.shellCustomColor = ev.target.value;
        prefs.shellTheme = 'custom';
        savePrefs();
        applyShellTheme();
      };
    }

    // Fatal escape hatch buttons (no reload API used)
    document.getElementById('fatalResetBtn').onclick = () => {
      if (store) {
        try { store.removeItem(STORE_KEY_PREFS); store.removeItem(STORE_KEY_SCORES); } catch { /* ignore */ }
      }
      location.replace(location.href);
    };
    document.getElementById('fatalReloadBtn').onclick = () => {
      location.replace(location.href);
    };

    // Keyboard shortcuts: '?' Help, Space draw, Enter meld/layoff/discard, Z undo, S sort
    document.addEventListener('keydown', ev => {
      if (document.querySelector('dialog[open]')) return;
      if (ev.target && /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === '?') {
        document.getElementById('helpDialog')?.showModal();
      } else if (ev.key === ' ' && isHumanTurn() && gameState && gameState.phase === 'draw') {
        ev.preventDefault();
        applyAndAdvance({ type: 'drawStock', seat: gameState.currentPlayer }, false);
      } else if (ev.key === 'Enter' && isHumanTurn() && gameState && gameState.phase === 'play') {
        const meldBtn = document.getElementById('meldBtn');
        const layBtn = document.getElementById('layoffBtn');
        const discBtn = document.getElementById('discardBtn');
        if (meldBtn && !meldBtn.disabled) meldBtn.click();
        else if (layBtn && !layBtn.disabled) layBtn.click();
        else if (discBtn && !discBtn.disabled) discBtn.click();
      } else if (ev.key === 'z' || ev.key === 'Z') {
        performUndo();
      } else if (ev.key === 's' || ev.key === 'S') {
        document.getElementById('sortBtn')?.click();
      }
    });
  }

  function applyUrlParamsOnBoot() {
    const hash = location.hash ? location.hash.slice(1) : '';
    const sp = new URLSearchParams(hash);
    const rulesParam = sp.get('rules');
    if (rulesParam) {
      try { prefs.rules = Core.normalizeRules(JSON.parse(decodeURIComponent(rulesParam))); } catch { /* ignore */ }
    }
    const pzId = sp.get('puzzle');
    if (pzId) {
      const pz = Core.PUZZLES.find(x => x.id === pzId);
      if (pz) { startNewRound({ puzzleDeal: pz.deal, keepMatch: false }); return { startedPuzzle: true, pendingRoom: '' }; }
    }
    let pendingRoom = '';
    const roomParam = new URLSearchParams(location.search).get('room');
    if (roomParam && P2P) {
      const code = P2P.normalizeRoomCode(roomParam);
      if (code.length === 4) {
        const inp = document.getElementById('joinRoomInput');
        if (inp) inp.value = code;
        appMode = 'p2p';
        pendingRoom = code;
      }
    }
    return { startedPuzzle: false, pendingRoom };
  }

  // --- Boot ---
  function boot() {
    initSelectors();
    bindEvents();
    applyAppearance();
    initPaneResizer();
    const initialLang = resolveInitialLang();
    applyLanguage(initialLang);
    const bootParams = applyUrlParamsOnBoot();
    if (!bootParams.startedPuzzle) {
      startNewRound({ rules: prefs.rules, keepMatch: false });
    }
    if (bootParams.pendingRoom) {
      syncModeDialogFromPrefs();
      const dlg = document.getElementById('modeDialog');
      if (dlg && !dlg.open) dlg.showModal();
      const joinBtn = document.getElementById('joinRoomBtn');
      if (joinBtn) joinBtn.focus();
      toast(t('roomInviteReady', { r: bootParams.pendingRoom }));
    }
    // Expose lightweight debug hook for automated E2E verification (read-only view + no cheat)
    window.rummy500App = {
      getState: () => gameState,
      getAppMode: () => appMode,
      getCurrentTab: () => currentTab,
      openPuzzle: id => {
        const pz = Core.PUZZLES.find(x => x.id === id);
        if (pz) startNewRound({ puzzleDeal: pz.deal, keepMatch: false });
      }
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();

async function copyWithFallback(text) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Clipboard access can be unavailable even on a secure origin.
  }
  const active = document.activeElement;
  const field = document.createElement('textarea');
  field.readOnly = true;
  field.value = text;
  field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;font-size:16px';
  (active?.closest('dialog[open]') || document.body).append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    if (!document.execCommand('copy')) throw new Error('Copy unavailable');
  } finally {
    field.remove();
    active?.focus({ preventScroll: true });
  }
}
