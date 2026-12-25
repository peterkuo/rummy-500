/*
 * Pure JS ISO/IEC 18004 QR Code encoder (Byte mode, Versions 1-10, EC L/M).
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 * Exposes QrEncode(text, ecLevel) -> { size, modules, toSvg(opts) }.
 */
(function (root) {
  'use strict';

  // GF(256) with primitive polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  }
  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  // [totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
  // Version index 1..10
  const RS_TABLE = {
    L: [
      null,
      [26, 7, 1, 19, 0, 0],
      [44, 10, 1, 34, 0, 0],
      [70, 15, 1, 55, 0, 0],
      [100, 20, 1, 80, 0, 0],
      [134, 26, 1, 108, 0, 0],
      [172, 18, 2, 68, 0, 0],
      [196, 20, 2, 78, 0, 0],
      [242, 24, 2, 97, 0, 0],
      [292, 30, 2, 116, 0, 0],
      [346, 18, 2, 68, 2, 69]
    ],
    M: [
      null,
      [26, 10, 1, 16, 0, 0],
      [44, 16, 1, 28, 0, 0],
      [70, 26, 1, 44, 0, 0],
      [100, 18, 2, 32, 0, 0],
      [134, 24, 2, 43, 0, 0],
      [172, 16, 4, 27, 0, 0],
      [196, 18, 4, 31, 0, 0],
      [242, 22, 2, 38, 2, 39],
      [292, 22, 3, 36, 2, 37],
      [346, 26, 4, 43, 1, 44]
    ]
  };

  const ALIGN_POS = [
    null,
    [], [6, 18], [6, 22], [6, 26], [6, 30],
    [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]
  ];

  // Format bits (level + mask) pre-encoded with BCH(15,5) and XOR 0x5412
  const EC_BITS = { M: 0, L: 1 };
  function formatBits(level, mask) {
    const data = ((EC_BITS[level] << 3) | mask) & 0x1f;
    let d = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((d >>> i) & 1) d ^= poly << (i - 10);
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function versionBits(ver) {
    let d = ver << 12;
    const poly = 0x1f25;
    for (let i = 17; i >= 12; i--) {
      if ((d >>> i) & 1) d ^= poly << (i - 12);
    }
    return (ver << 12) | d;
  }

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(str));
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        const c2 = str.charCodeAt(++i);
        const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function encodeDataCodewords(bytes, version, level) {
    const [, , g1b, g1d, g2b, g2d] = RS_TABLE[level][version];
    const dataCap = g1b * g1d + g2b * g2d;
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);
    const maxBits = dataCap * 8;
    const term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);
    const cw = new Uint8Array(dataCap);
    for (let i = 0; i < bits.length / 8; i++) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j];
      cw[i] = v;
    }
    const pads = [0xec, 0x11];
    for (let i = bits.length / 8, p = 0; i < dataCap; i++, p ^= 1) cw[i] = pads[p];
    return cw;
  }

  function buildCodewords(bytes, version, level) {
    const [, ecLen, g1b, g1d, g2b, g2d] = RS_TABLE[level][version];
    const data = encodeDataCodewords(bytes, version, level);
    const blocks = [];
    const ecs = [];
    let off = 0;
    for (let i = 0; i < g1b; i++) {
      const blk = data.slice(off, off + g1d); off += g1d;
      blocks.push(blk); ecs.push(rsRemainder(blk, ecLen));
    }
    for (let i = 0; i < g2b; i++) {
      const blk = data.slice(off, off + g2d); off += g2d;
      blocks.push(blk); ecs.push(rsRemainder(blk, ecLen));
    }
    const out = [];
    const maxD = Math.max(g1d, g2d);
    for (let i = 0; i < maxD; i++) {
      for (const blk of blocks) if (i < blk.length) out.push(blk[i]);
    }
    for (let i = 0; i < ecLen; i++) {
      for (const ec of ecs) out.push(ec[i]);
    }
    return out;
  }

  function maskFn(id, r, c) {
    switch (id) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
      case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
      case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
      case 7: return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
      default: return false;
    }
  }

  function createMatrix(version) {
    const size = 17 + version * 4;
    const mat = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const func = Array.from({ length: size }, () => new Uint8Array(size));

    const set = (r, c, v) => {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        mat[r][c] = v ? 1 : 0;
        func[r][c] = 1;
      }
    };

    const drawFinder = (tr, tc) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          set(tr + r, tc + c, inOuter && (border || center));
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      set(6, i, i % 2 === 0);
      set(i, 6, i % 2 === 0);
    }

    const pos = ALIGN_POS[version];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
        const cr = pos[i], cc = pos[j];
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            set(cr + r, cc + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
          }
        }
      }
    }

    // Reserve format areas + dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        set(8, i, 0);
        set(i, 8, 0);
      }
    }
    for (let i = size - 8; i < size; i++) {
      set(8, i, 0);
      set(i, 8, 0);
    }
    set(size - 8, 8, 1);

    if (version >= 7) {
      const vb = versionBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = (vb >>> i) & 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        set(r, c, bit);
        set(c, r, bit);
      }
    }

    return { size, mat, func };
  }

  function applyFormat(mat, size, level, mask) {
    const fb = formatBits(level, mask);
    for (let i = 0; i <= 5; i++) mat[8][i] = (fb >>> i) & 1;
    mat[8][7] = (fb >>> 6) & 1;
    mat[8][8] = (fb >>> 7) & 1;
    mat[7][8] = (fb >>> 8) & 1;
    for (let i = 9; i < 15; i++) mat[14 - i][8] = (fb >>> i) & 1;
    for (let i = 0; i < 8; i++) mat[size - 1 - i][8] = (fb >>> i) & 1;
    for (let i = 8; i < 15; i++) mat[8][size - 15 + i] = (fb >>> i) & 1;
  }

  function placeData(mat, func, size, codewords, mask) {
    const totalBits = codewords.length * 8;
    let bitIdx = 0;
    let dir = -1;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = dir === -1 ? size - 1 - step : step;
        for (let k = 0; k < 2; k++) {
          const c = right - k;
          if (func[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          if (maskFn(mask, r, c)) bit ^= 1;
          mat[r][c] = bit;
        }
      }
      dir = -dir;
    }
  }

  function penalty(mat, size) {
    let score = 0;
    // N1: 5+ consecutive same color
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (mat[r][c] === mat[r][c - 1]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (mat[r][c] === mat[r - 1][c]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    // N2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
      }
    }
    // N3: finder-like patterns
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= size - 11; c++) {
        let m1 = true, m2 = true, c1 = true, c2 = true;
        for (let k = 0; k < 11; k++) {
          if (mat[r][c + k] !== p1[k]) m1 = false;
          if (mat[r][c + k] !== p2[k]) m2 = false;
          if (mat[c + k][r] !== p1[k]) c1 = false;
          if (mat[c + k][r] !== p2[k]) c2 = false;
        }
        if (m1 || m2) score += 40;
        if (c1 || c2) score += 40;
      }
    }
    // N4: dark ratio
    let dark = 0;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += mat[r][c];
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function toSvg(modules, size, opts) {
    const o = opts || {};
    const margin = o.margin == null ? 2 : o.margin;
    const fg = o.fg || '#2c2a26';
    const bg = o.bg || '#ffffff';
    const dim = size + margin * 2;
    const px = o.pixelSize || 200;
    let d = '';
    for (let r = 0; r < size; r++) {
      let runStart = -1;
      for (let c = 0; c <= size; c++) {
        const dark = c < size && modules[r][c];
        if (dark && runStart === -1) runStart = c;
        else if (!dark && runStart !== -1) {
          d += 'M' + (runStart + margin) + ',' + (r + margin) + 'h' + (c - runStart) + 'v1h-' + (c - runStart) + 'z';
          runStart = -1;
        }
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim +
      '" width="' + px + '" height="' + px + '" shape-rendering="crispEdges" role="img" aria-label="QR Code">' +
      '<rect width="' + dim + '" height="' + dim + '" fill="' + bg + '"/>' +
      '<path d="' + d + '" fill="' + fg + '"/></svg>';
  }

  function QrEncode(text, ecLevel) {
    const level = ecLevel === 'M' ? 'M' : 'L';
    const bytes = utf8Bytes(String(text || ''));
    let version = 0;
    for (let v = 1; v <= 10; v++) {
      const [, , g1b, g1d, g2b, g2d] = RS_TABLE[level][v];
      const cap = g1b * g1d + g2b * g2d;
      const headerBytes = v <= 9 ? 2 : 3;
      if (bytes.length + headerBytes <= cap) {
        version = v;
        break;
      }
    }
    if (!version) throw new Error('QR payload too long: ' + bytes.length + ' bytes');
    const codewords = buildCodewords(bytes, version, level);
    const { size, mat: base, func } = createMatrix(version);
    let bestMask = 0, bestScore = Infinity, bestMat = null;
    for (let m = 0; m < 8; m++) {
      const candidate = base.map(row => new Int8Array(row));
      placeData(candidate, func, size, codewords, m);
      applyFormat(candidate, size, level, m);
      const s = penalty(candidate, size);
      if (s < bestScore) { bestScore = s; bestMask = m; bestMat = candidate; }
    }
    const modules = bestMat.map(row => Array.from(row, v => v === 1));
    return {
      version,
      size,
      mask: bestMask,
      level,
      modules,
      toSvg: opts => toSvg(modules, size, opts)
    };
  }

  root.QrEncode = QrEncode;
  if (typeof module !== 'undefined' && module.exports) module.exports = { QrEncode };
})(typeof globalThis !== 'undefined' ? globalThis : this);
