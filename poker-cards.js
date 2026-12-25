/*
 * Shared pure-SVG poker card renderer & standard 52/54-card model.
 * Standard cards: 0..51 where suit = Math.floor(id / 13) (0=C, 1=D, 2=H, 3=S)
 * and face = id % 13 (0=A, 1=2, 2=3, ..., 10=J, 11=Q, 12=K).
 * Optional Jokers: 52 = JB (Black Joker), 53 = JR (Red Joker).
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const SUIT_CODES = ['C', 'D', 'H', 'S'];
  const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'];
  const FACE_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUIT_NAMES = {
    en: ['Clubs', 'Diamonds', 'Hearts', 'Spades'],
    'zh-TW': ['梅花', '方塊', '紅心', '黑桃']
  };

  function isJoker(id) { return id === 52 || id === 53; }
  function suitOf(id) { return isJoker(id) ? (id === 53 ? 2 : 3) : ((id / 13) | 0); }
  function faceOf(id) { return isJoker(id) ? id : (id % 13); }
  function makeCard(suit, face) { return suit * 13 + face; }

  function cardCode(id) {
    if (id === 52) return 'JB';
    if (id === 53) return 'JR';
    if (id < 0 || id > 51) return '??';
    return SUIT_CODES[suitOf(id)] + FACE_LABELS[faceOf(id)];
  }

  function cardLabel(id) {
    if (id === 52) return '★B';
    if (id === 53) return '★R';
    if (id < 0 || id > 51) return '?';
    return SUIT_SYMBOLS[suitOf(id)] + FACE_LABELS[faceOf(id)];
  }

  function parseCard(str) {
    if (typeof str !== 'string') return -1;
    const s = str.trim().toUpperCase().replace('♣', 'C').replace('♦', 'D').replace('♥', 'H').replace('♠', 'S');
    if (s === 'JB' || s === '★B' || s === 'BJ') return 52;
    if (s === 'JR' || s === '★R' || s === 'RJ') return 53;
    if (s.length < 2) return -1;
    const sc = SUIT_CODES.indexOf(s[0]);
    if (sc !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(1));
      if (f !== -1) return makeCard(sc, f);
    }
    const scEnd = SUIT_CODES.indexOf(s[s.length - 1]);
    if (scEnd !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(0, -1));
      if (f !== -1) return makeCard(scEnd, f);
    }
    return -1;
  }

  function suitColor(suit, fourColor) {
    if (fourColor) {
      return ['#1f7a4c', '#1e62a8', '#c0392b', '#22201d'][suit];
    }
    return suit === 1 || suit === 2 ? '#b83227' : '#22201d';
  }

  function suitPath(suit) {
    switch (suit) {
      case 0: // Club
        return '<circle cx="50" cy="30" r="17"/><circle cx="32" cy="52" r="16"/><circle cx="68" cy="52" r="16"/><path d="M44 50 L38 86 L62 86 L56 50 Z"/>';
      case 1: // Diamond
        return '<path d="M50 8 L84 50 L50 92 L16 50 Z"/>';
      case 2: // Heart
        return '<path d="M50 88 C20 66 10 46 10 31 C10 18 20 10 32 10 C41 10 47 16 50 24 C53 16 59 10 68 10 C80 10 90 18 90 31 C90 46 80 66 50 88 Z"/>';
      case 3: // Spade
        return '<path d="M50 8 C50 8 88 38 88 57 C88 69 78 76 66 76 C59 76 54 72 52 67 C52 76 57 84 65 90 L35 90 C43 84 48 76 48 67 C46 72 41 76 34 76 C22 76 12 69 12 57 C12 38 50 8 50 8 Z"/>';
      default:
        return '';
    }
  }

  function courtEmblem(face, color) {
    if (face === 10) {
      return '<g fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linejoin="round">' +
        '<path d="M22 28 L50 18 L78 28 L72 68 L50 84 L28 68 Z" fill="' + color + '" fill-opacity="0.09"/>' +
        '<path d="M50 24 L50 76 M34 40 L66 40"/>' +
        '<polygon points="50,24 58,40 50,52 42,40" fill="' + color + '" fill-opacity="0.72"/>' +
        '<circle cx="50" cy="64" r="5" fill="' + color + '"/></g>';
    }
    if (face === 11) {
      return '<g fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linejoin="round">' +
        '<rect x="20" y="20" width="60" height="62" rx="10" fill="' + color + '" fill-opacity="0.08"/>' +
        '<path d="M28 66 L34 38 L50 52 L66 38 L72 66 Z" fill="' + color + '" fill-opacity="0.72"/>' +
        '<circle cx="34" cy="34" r="3.5" fill="' + color + '"/>' +
        '<circle cx="50" cy="30" r="4" fill="' + color + '"/>' +
        '<circle cx="66" cy="34" r="3.5" fill="' + color + '"/></g>';
    }
    return '<g fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linejoin="round">' +
      '<rect x="20" y="20" width="60" height="62" rx="6" fill="' + color + '" fill-opacity="0.09"/>' +
      '<path d="M28 66 L28 40 L40 52 L50 32 L60 52 L72 40 L72 66 Z" fill="' + color + '" fill-opacity="0.78"/>' +
      '<line x1="28" y1="73" x2="72" y2="73" stroke-width="3.2"/></g>';
  }

  function jokerEmblem(isRed) {
    const c = isRed ? '#b83227' : '#2c2a26';
    const acc = '#d49f28';
    return '<g fill="none" stroke="' + c + '" stroke-width="2.1" stroke-linejoin="round">' +
      '<polygon points="35,28 41,44 57,44 44,54 49,70 35,60 21,70 26,54 13,44 29,44" fill="' + c + '" fill-opacity="0.14"/>' +
      '<circle cx="35" cy="50" r="7" fill="' + acc + '" fill-opacity="0.85" stroke="' + c + '" stroke-width="1.6"/>' +
      '<circle cx="35" cy="24" r="2.6" fill="' + c + '"/>' +
      '<circle cx="14" cy="42" r="2.2" fill="' + acc + '"/>' +
      '<circle cx="56" cy="42" r="2.2" fill="' + acc + '"/></g>';
  }

  function renderCardSVG(id, opts) {
    const o = opts || {};
    if (o.faceDown || id < 0 || id > 53) {
      return '<svg class="pcard-svg" viewBox="0 0 70 100" aria-hidden="true">' +
        '<rect x="1.5" y="1.5" width="67" height="97" rx="7" fill="#345747" stroke="#e8e2d4" stroke-width="2"/>' +
        '<rect x="6.5" y="6.5" width="57" height="87" rx="4" fill="none" stroke="#c8d5cd" stroke-opacity="0.55" stroke-width="1.2"/>' +
        '<path d="M35 20 L55 50 L35 80 L15 50 Z" fill="none" stroke="#f4f1e8" stroke-opacity="0.45" stroke-width="1.5"/>' +
        '<path d="M35 30 L47 50 L35 70 L23 50 Z" fill="#f4f1e8" fill-opacity="0.18"/>' +
        '<circle cx="35" cy="50" r="4" fill="#f4f1e8" fill-opacity="0.55"/></svg>';
    }
    const bg = o.locked ? '#ece9e2' : o.selected ? '#fffaf0' : o.hinted ? '#f3faf5' : '#fbfaf6';
    const stroke = o.selected ? '#38574a' : o.hinted ? '#2f7a53' : o.mustUse ? '#b96d1a' : '#ccc4b4';
    const sw = (o.selected || o.hinted || o.mustUse) ? '3' : '1.4';

    if (isJoker(id)) {
      const isRed = id === 53;
      const color = isRed ? '#b83227' : '#2c2a26';
      const label = isRed ? 'JR' : 'JB';
      return '<svg class="pcard-svg" viewBox="0 0 70 100" aria-hidden="true">' +
        '<rect x="1.5" y="1.5" width="67" height="97" rx="7" fill="' + bg + '" stroke="' + stroke + '" stroke-width="' + sw + '"/>' +
        '<text x="15" y="21" text-anchor="middle" fill="' + color + '" font-family="ui-sans-serif,system-ui,-apple-system,sans-serif" font-weight="800" font-size="14" letter-spacing="-0.6">' + label + '</text>' +
        '<text x="14" y="34" text-anchor="middle" fill="#b9891f" font-family="ui-sans-serif,system-ui,sans-serif" font-weight="800" font-size="11">★</text>' +
        '<g transform="rotate(180 35 50)" opacity="0.82">' +
        '<text x="15" y="21" text-anchor="middle" fill="' + color + '" font-family="ui-sans-serif,system-ui,sans-serif" font-weight="700" font-size="12">' + label + '</text></g>' +
        jokerEmblem(isRed) +
        '<text x="35" y="88" text-anchor="middle" fill="' + color + '" font-family="ui-sans-serif,system-ui,sans-serif" font-weight="700" font-size="8.5" letter-spacing="1.2">JOKER</text>' +
        '</svg>';
    }

    const suit = suitOf(id);
    const face = faceOf(id);
    const rankStr = FACE_LABELS[face];
    const color = suitColor(suit, Boolean(o.fourColor));
    const isTen = face === 9;
    const sp = suitPath(suit);
    const rankSize = isTen ? '18.5' : '22';
    const rankX = isTen ? '14.5' : '14';

    let center;
    if (face >= 10) {
      center = '<g transform="translate(9,24) scale(0.52)">' + courtEmblem(face, color) + '</g>';
    } else if (face === 0) {
      center = '<g transform="translate(15,30) scale(0.40)" fill="' + color + '">' + sp + '</g>';
    } else {
      center = '<g transform="translate(19,35) scale(0.32)" fill="' + color + '" fill-opacity="0.92">' + sp + '</g>';
    }

    return '<svg class="pcard-svg" viewBox="0 0 70 100" aria-hidden="true">' +
      '<rect x="1.5" y="1.5" width="67" height="97" rx="7" fill="' + bg + '" stroke="' + stroke + '" stroke-width="' + sw + '"/>' +
      '<text x="' + rankX + '" y="22" text-anchor="middle" fill="' + color + '" font-family="ui-sans-serif,system-ui,-apple-system,sans-serif" font-weight="800" font-size="' + rankSize + '" letter-spacing="' + (isTen ? '-1.2' : '0') + '">' + rankStr + '</text>' +
      '<g transform="translate(5.5,25.5) scale(0.17)" fill="' + color + '">' + sp + '</g>' +
      '<g transform="rotate(180 35 50)" opacity="0.88">' +
      '<text x="' + rankX + '" y="22" text-anchor="middle" fill="' + color + '" font-family="ui-sans-serif,system-ui,-apple-system,sans-serif" font-weight="700" font-size="' + (isTen ? '13' : '15') + '">' + rankStr + '</text>' +
      '<g transform="translate(7.5,25) scale(0.13)" fill="' + color + '">' + sp + '</g></g>' +
      center +
      '</svg>';
  }

  function renderMiniBack() {
    return '<span class="pcard-mini-back" aria-hidden="true"></span>';
  }

  const api = {
    SUIT_CODES,
    SUIT_SYMBOLS,
    FACE_LABELS,
    SUIT_NAMES,
    isJoker,
    suitOf,
    faceOf,
    makeCard,
    cardCode,
    cardLabel,
    parseCard,
    suitColor,
    suitPath,
    renderCardSVG,
    renderMiniBack
  };

  root.PokerCards = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
