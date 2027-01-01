/**
 * Minimal, zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Versions 1–40).
 * Produces crisp SVG paths with a standard 4-module quiet zone for reliable scanning.
 */

export type QrErrorCorrectionLevel = 'L' | 'M';

export interface QrMatrix {
  version: number;
  size: number;
  /** Row-major 0/1 module values (`size * size`). */
  modules: Uint8Array;
}

const EC_FORMAT_BITS: Record<QrErrorCorrectionLevel, number> = {
  L: 1, // 01
  M: 0, // 00
};

// ISO/IEC 18004 Table 9 — ECC codewords per block (index 0 unused; versions 1..40).
const ECC_CODEWORDS_PER_BLOCK: Record<QrErrorCorrectionLevel, readonly number[]> = {
  L: [
    -1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28,
    30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  M: [
    -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  ],
};

// ISO/IEC 18004 Table 9 — Total error correction blocks (index 0 unused; versions 1..40).
const NUM_ERROR_CORRECTION_BLOCKS: Record<QrErrorCorrectionLevel, readonly number[]> = {
  L: [
    -1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13,
    14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
  ],
  M: [
    -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23,
    25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
};

function getNumRawDataModules(ver: number): number {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

function getNumDataCodewords(ver: number, ecl: QrErrorCorrectionLevel): number {
  return (
    Math.floor(getNumRawDataModules(ver) / 8) -
    ECC_CODEWORDS_PER_BLOCK[ecl][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl][ver]
  );
}

function getAlignmentPatternPositions(ver: number): number[] {
  if (ver === 1) return [];
  const numAlign = Math.floor(ver / 7) + 2;
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const result = [6];
  for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step) {
    result.splice(1, 0, pos);
  }
  return result;
}

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function reedSolomonComputeDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function reedSolomonComputeRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let j = 0; j < divisor.length; j++) {
      result[j] ^= gfMultiply(divisor[j], factor);
    }
  }
  return result;
}

function appendBits(val: number, len: number, bitBuf: number[]): void {
  for (let i = len - 1; i >= 0; i--) {
    bitBuf.push((val >>> i) & 1);
  }
}

function buildDataCodewords(bytes: Uint8Array, ver: number, ecl: QrErrorCorrectionLevel): Uint8Array {
  const dataCapacityBits = getNumDataCodewords(ver, ecl) * 8;
  const bitBuf: number[] = [];

  // Byte mode indicator (0100) + character count indicator (8 bits for V1–9, 16 bits for V10–40).
  appendBits(0b0100, 4, bitBuf);
  appendBits(bytes.length, ver <= 9 ? 8 : 16, bitBuf);
  for (let i = 0; i < bytes.length; i++) {
    appendBits(bytes[i], 8, bitBuf);
  }

  // Terminator (up to 4 zero bits) and pad to byte boundary.
  appendBits(0, Math.min(4, dataCapacityBits - bitBuf.length), bitBuf);
  appendBits(0, (8 - (bitBuf.length % 8)) % 8, bitBuf);

  // Alternating pad codewords (0xEC, 0x11).
  for (let padByte = 0xec; bitBuf.length < dataCapacityBits; padByte ^= 0xec ^ 0x11) {
    appendBits(padByte, 8, bitBuf);
  }

  const dataCodewords = new Uint8Array(bitBuf.length / 8);
  for (let i = 0; i < bitBuf.length; i++) {
    dataCodewords[i >>> 3] |= bitBuf[i] << (7 - (i & 7));
  }
  return dataCodewords;
}

function addEccAndInterleave(
  data: Uint8Array,
  ver: number,
  ecl: QrErrorCorrectionLevel
): Uint8Array {
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl][ver];
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecl][ver];
  const rawCodewords = Math.floor(getNumRawDataModules(ver) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);

  const blocks: Uint8Array[] = [];
  const rsDiv = reedSolomonComputeDivisor(blockEccLen);
  let k = 0;
  for (let i = 0; i < numBlocks; i++) {
    const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
    const dat = data.subarray(k, k + datLen);
    k += datLen;
    const ecc = reedSolomonComputeRemainder(dat, rsDiv);
    const block = new Uint8Array(shortBlockLen + 1);
    block.set(dat, 0);
    // Pad short blocks at index (shortBlockLen - blockEccLen) with unused slot for interleaving.
    block.set(ecc, shortBlockLen - blockEccLen + 1);
    blocks.push(block);
  }

  const result = new Uint8Array(rawCodewords);
  let out = 0;
  for (let i = 0; i < shortBlockLen + 1; i++) {
    for (let j = 0; j < numBlocks; j++) {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) {
        result[out++] = blocks[j][i];
      }
    }
  }
  return result;
}

function getMaskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function computePenaltyScore(modules: Uint8Array, size: number): number {
  let result = 0;

  // N1: Adjacent modules in row/column with same color (run >= 5).
  for (let y = 0; y < size; y++) {
    let runColor = modules[y * size];
    let runLen = 1;
    for (let x = 1; x < size; x++) {
      const c = modules[y * size + x];
      if (c === runColor) {
        runLen++;
        if (runLen === 5) result += 3;
        else if (runLen > 5) result += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  }
  for (let x = 0; x < size; x++) {
    let runColor = modules[x];
    let runLen = 1;
    for (let y = 1; y < size; y++) {
      const c = modules[y * size + x];
      if (c === runColor) {
        runLen++;
        if (runLen === 5) result += 3;
        else if (runLen > 5) result += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  }

  // N2: 2x2 blocks of same color.
  for (let y = 0; y < size - 1; y++) {
    const row = y * size;
    const nextRow = row + size;
    for (let x = 0; x < size - 1; x++) {
      const c = modules[row + x];
      if (c === modules[row + x + 1] && c === modules[nextRow + x] && c === modules[nextRow + x + 1]) {
        result += 3;
      }
    }
  }

  // N3: Finder-like 1:1:3:1:1 patterns with 4 light modules on either side.
  const isFinderLike = (get: (i: number) => number, start: number): boolean => {
    // 10111010000 or 00001011101
    return (
      (get(start) === 1 &&
        get(start + 1) === 0 &&
        get(start + 2) === 1 &&
        get(start + 3) === 1 &&
        get(start + 4) === 1 &&
        get(start + 5) === 0 &&
        get(start + 6) === 1 &&
        get(start + 7) === 0 &&
        get(start + 8) === 0 &&
        get(start + 9) === 0 &&
        get(start + 10) === 0) ||
      (get(start) === 0 &&
        get(start + 1) === 0 &&
        get(start + 2) === 0 &&
        get(start + 3) === 0 &&
        get(start + 4) === 1 &&
        get(start + 5) === 0 &&
        get(start + 6) === 1 &&
        get(start + 7) === 1 &&
        get(start + 8) === 1 &&
        get(start + 9) === 0 &&
        get(start + 10) === 1)
    );
  };
  for (let y = 0; y < size; y++) {
    const row = y * size;
    const getRow = (i: number) => modules[row + i];
    for (let x = 0; x <= size - 11; x++) {
      if (isFinderLike(getRow, x)) result += 40;
    }
  }
  for (let x = 0; x < size; x++) {
    const getCol = (i: number) => modules[i * size + x];
    for (let y = 0; y <= size - 11; y++) {
      if (isFinderLike(getCol, y)) result += 40;
    }
  }

  // N4: Balance of dark and light modules.
  let dark = 0;
  for (let i = 0; i < modules.length; i++) dark += modules[i];
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  result += Math.max(0, k) * 10;

  return result;
}

/** Encodes a UTF-8 string into an ISO/IEC 18004 QR Code matrix. */
export function encodeQrCode(text: string, ecl: QrErrorCorrectionLevel = 'M'): QrMatrix {
  const bytes = new TextEncoder().encode(text);

  // Pick the smallest version that holds the byte payload.
  let ver = 1;
  while (ver <= 40) {
    const headerBits = 4 + (ver <= 9 ? 8 : 16);
    const neededBits = headerBits + bytes.length * 8;
    if (neededBits <= getNumDataCodewords(ver, ecl) * 8) break;
    ver++;
  }
  if (ver > 40) {
    throw new RangeError('Input too long for QR code');
  }

  const size = ver * 4 + 17;
  const modules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  const setFunctionModule = (x: number, y: number, dark: boolean) => {
    const idx = y * size + x;
    modules[idx] = dark ? 1 : 0;
    isFunction[idx] = 1;
  };

  const drawFinderPattern = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const xx = cx + dx;
        const yy = cy + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunctionModule(xx, yy, dist !== 2 && dist !== 4);
        }
      }
    }
  };

  const drawAlignmentPattern = (cx: number, cy: number) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        setFunctionModule(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  };

  const drawFormatBits = (mask: number) => {
    const data = (EC_FORMAT_BITS[ecl] << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    }
    const bits = ((data << 10) | rem) ^ 0x5412;

    for (let i = 0; i <= 5; i++) setFunctionModule(8, i, ((bits >>> i) & 1) !== 0);
    setFunctionModule(8, 7, ((bits >>> 6) & 1) !== 0);
    setFunctionModule(8, 8, ((bits >>> 7) & 1) !== 0);
    setFunctionModule(7, 8, ((bits >>> 8) & 1) !== 0);
    for (let i = 9; i < 15; i++) setFunctionModule(14 - i, 8, ((bits >>> i) & 1) !== 0);

    for (let i = 0; i < 8; i++) setFunctionModule(size - 1 - i, 8, ((bits >>> i) & 1) !== 0);
    for (let i = 8; i < 15; i++) setFunctionModule(8, size - 15 + i, ((bits >>> i) & 1) !== 0);
    setFunctionModule(8, size - 8, true);
  };

  const drawVersionBits = () => {
    if (ver < 7) return;
    let rem = ver;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunctionModule(a, b, dark);
      setFunctionModule(b, a, dark);
    }
  };

  // Timing patterns.
  for (let i = 0; i < size; i++) {
    setFunctionModule(6, i, i % 2 === 0);
    setFunctionModule(i, 6, i % 2 === 0);
  }

  // Finder patterns (top-left, top-right, bottom-left).
  drawFinderPattern(3, 3);
  drawFinderPattern(size - 4, 3);
  drawFinderPattern(3, size - 4);

  // Alignment patterns.
  const alignPos = getAlignmentPatternPositions(ver);
  for (let i = 0; i < alignPos.length; i++) {
    for (let j = 0; j < alignPos.length; j++) {
      if (
        !(i === 0 && j === 0) &&
        !(i === 0 && j === alignPos.length - 1) &&
        !(i === alignPos.length - 1 && j === 0)
      ) {
        drawAlignmentPattern(alignPos[i], alignPos[j]);
      }
    }
  }

  // Reserve format and version modules before placing codewords.
  drawFormatBits(0);
  drawVersionBits();

  // Interleave data and Reed-Solomon ECC codewords, then place in upward/downward zig-zag.
  const dataCodewords = buildDataCodewords(bytes, ver, ecl);
  const allCodewords = addEccAndInterleave(dataCodewords, ver, ecl);

  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        const idx = y * size + x;
        if (!isFunction[idx] && bitIdx < allCodewords.length * 8) {
          modules[idx] = (allCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
      }
    }
  }

  // Evaluate all 8 mask patterns and choose the lowest penalty score.
  const applyMask = (mask: number) => {
    for (let y = 0; y < size; y++) {
      const row = y * size;
      for (let x = 0; x < size; x++) {
        if (!isFunction[row + x] && getMaskBit(mask, x, y)) {
          modules[row + x] ^= 1;
        }
      }
    }
  };

  let bestMask = 0;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask);
    drawFormatBits(mask);
    const penalty = computePenaltyScore(modules, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
    }
    applyMask(mask); // Undo mask via XOR.
  }

  applyMask(bestMask);
  drawFormatBits(bestMask);

  return { version: ver, size, modules };
}

/** Converts a QR matrix into a single SVG path string with optional quiet-zone offset. */
export function qrMatrixToSvgPath(qr: QrMatrix, quietZone = 4): string {
  const parts: string[] = [];
  const { size, modules } = qr;
  for (let y = 0; y < size; y++) {
    const row = y * size;
    let x = 0;
    while (x < size) {
      if (!modules[row + x]) {
        x++;
        continue;
      }
      const startX = x;
      while (x < size && modules[row + x]) x++;
      const runLen = x - startX;
      parts.push(`M${startX + quietZone},${y + quietZone}h${runLen}v1h-${runLen}z`);
    }
  }
  return parts.join('');
}
