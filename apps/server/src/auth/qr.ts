// Minimal zero-dependency QR Code generator in TypeScript for terminal display
// Supports Byte mode with Error Correction Level L/M

interface QRMatrix {
  size: number;
  data: number[][]; // 1 for black/dark, 0 for white/light, -1 for unassigned
}

// Reed-Solomon Galois Field (256) tables
const GF256_EXP = new Uint8Array(512);
const GF256_LOG = new Uint8Array(256);

(function initGaloisField() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF256_EXP[i] = x;
    GF256_EXP[i + 255] = x;
    GF256_LOG[x] = i;
    x <<= 1;
    if (x >= 256) x ^= 0x11d;
  }
})();

function gfMultiply(x: number, y: number): number {
  if (x === 0 || y === 0) return 0;
  return GF256_EXP[GF256_LOG[x] + GF256_LOG[y]];
}

function polyMultiply(p1: any, p2: any): any {
  const result = new Uint8Array(p1.length + p2.length - 1);
  for (let i = 0; i < p1.length; i++) {
    for (let j = 0; j < p2.length; j++) {
      result[i + j] ^= gfMultiply(p1[i], p2[j]);
    }
  }
  return result;
}

function getGeneratorPoly(degree: number): any {
  let poly: any = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    poly = polyMultiply(poly, new Uint8Array([1, GF256_EXP[i]]));
  }
  return poly;
}

function calculateReedSolomon(data: Uint8Array, eccCount: number): Uint8Array {
  const gen = getGeneratorPoly(eccCount);
  const buffer = new Uint8Array(data.length + eccCount);
  buffer.set(data);

  for (let i = 0; i < data.length; i++) {
    const lead = buffer[i];
    if (lead !== 0) {
      for (let j = 0; j < gen.length; j++) {
        buffer[i + j] ^= gfMultiply(gen[j], lead);
      }
    }
  }

  return new Uint8Array(buffer.subarray(data.length));
}

// Versions capacity for byte mode (EC Level L)
// Version 1: 17 bytes (21x21), Version 2: 32 bytes (25x25), Version 3: 53 bytes (29x29),
// Version 4: 78 bytes (33x33), Version 5: 106 bytes (37x37), Version 6: 134 bytes (41x41),
// Version 7: 154 bytes (45x45)
interface VersionSpec {
  version: number;
  size: number;
  totalBytes: number;
  dataBytes: number;
  eccBytes: number;
  alignPos: number[];
}

const VERSIONS: VersionSpec[] = [
  { version: 1, size: 21, totalBytes: 26, dataBytes: 19, eccBytes: 7, alignPos: [] },
  { version: 2, size: 25, totalBytes: 44, dataBytes: 34, eccBytes: 10, alignPos: [6, 18] },
  { version: 3, size: 29, totalBytes: 70, dataBytes: 55, eccBytes: 15, alignPos: [6, 22] },
  { version: 4, size: 33, totalBytes: 100, dataBytes: 80, eccBytes: 20, alignPos: [6, 26] },
  { version: 5, size: 37, totalBytes: 134, dataBytes: 108, eccBytes: 26, alignPos: [6, 30] },
  { version: 6, size: 41, totalBytes: 172, dataBytes: 136, eccBytes: 18, alignPos: [6, 34] },
  { version: 7, size: 45, totalBytes: 196, dataBytes: 156, eccBytes: 20, alignPos: [6, 22, 38] },
];

export function generateQRCodeMatrix(text: string): boolean[][] {
  const encoder = new TextEncoder();
  const rawBytes = encoder.encode(text);
  const byteCount = rawBytes.length;

  // Find lowest version that can hold this data
  let spec = VERSIONS.find((v) => v.dataBytes - 3 >= byteCount);
  if (!spec) {
    spec = VERSIONS[VERSIONS.length - 1];
  }

  // Encode data into bits: 4-bit mode (0100 for Byte) + 8-bit length + raw bytes
  const bitArray: number[] = [];
  function pushBits(val: number, len: number) {
    for (let i = len - 1; i >= 0; i--) {
      bitArray.push((val >> i) & 1);
    }
  }

  // Byte mode indicator: 0100
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for V1-V9 in byte mode)
  pushBits(byteCount, 8);
  for (const b of rawBytes) {
    pushBits(b, 8);
  }
  // Terminator up to 4 zero bits
  const capacityBits = spec.dataBytes * 8;
  const termLen = Math.min(4, capacityBits - bitArray.length);
  for (let i = 0; i < termLen; i++) bitArray.push(0);

  // Pad to multiple of 8
  while (bitArray.length % 8 !== 0) bitArray.push(0);

  // Pad bytes: 11101100 (0xEC) and 00010001 (0x11)
  const padPatterns = [0xec, 0x11];
  let padIdx = 0;
  while (bitArray.length < capacityBits) {
    pushBits(padPatterns[padIdx % 2], 8);
    padIdx++;
  }

  // Convert bits to byte array
  const dataBytes = new Uint8Array(spec.dataBytes);
  for (let i = 0; i < spec.dataBytes; i++) {
    let byteVal = 0;
    for (let b = 0; b < 8; b++) {
      byteVal = (byteVal << 1) | bitArray[i * 8 + b];
    }
    dataBytes[i] = byteVal;
  }

  // Error correction
  const ecc = calculateReedSolomon(dataBytes, spec.eccBytes);
  const finalStream = new Uint8Array(dataBytes.length + ecc.length);
  finalStream.set(dataBytes);
  finalStream.set(ecc, dataBytes.length);

  // Create matrix
  const size = spec.size;
  const matrix: number[][] = Array.from({ length: size }, () => Array(size).fill(-1));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  function setModule(r: number, c: number, val: number, isFunc: boolean = true) {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      matrix[r][c] = val;
      if (isFunc) isFunction[r][c] = true;
    }
  }

  // Finder patterns at top-left, top-right, bottom-left
  function drawFinder(row: number, col: number) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const nr = row + r;
        const nc = col + c;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
        if (r >= 0 && r <= 6 && c >= 0 && c <= 6) {
          if (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)) {
            setModule(nr, nc, 1);
          } else {
            setModule(nr, nc, 0);
          }
        } else {
          setModule(nr, nc, 0); // Separator
        }
      }
    }
  }

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  const positions = spec.alignPos;
  for (const r of positions) {
    for (const c of positions) {
      if (isFunction[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          if (Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0)) {
            setModule(r + dr, c + dc, 1);
          } else {
            setModule(r + dr, c + dc, 0);
          }
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    if (matrix[6][i] === -1) setModule(6, i, i % 2 === 0 ? 1 : 0);
    if (matrix[i][6] === -1) setModule(i, 6, i % 2 === 0 ? 1 : 0);
  }

  // Dark module
  setModule(size - 8, 8, 1);

  // Reserve format information areas
  for (let i = 0; i < 9; i++) {
    if (matrix[8][i] === -1) setModule(8, i, 0);
    if (matrix[i][8] === -1) setModule(i, 8, 0);
  }
  for (let i = 0; i < 8; i++) {
    if (matrix[8][size - 1 - i] === -1) setModule(8, size - 1 - i, 0);
    if (matrix[size - 1 - i][8] === -1) setModule(size - 1 - i, 8, 0);
  }

  // Place data bits using zigzag path
  let bitIndex = 0;
  const totalBits = finalStream.length * 8;
  let dir = -1; // Moving upwards first
  let c = size - 1;

  while (c > 0) {
    if (c === 6) c--; // Skip vertical timing column
    const rStart = dir === -1 ? size - 1 : 0;
    const rEnd = dir === -1 ? -1 : size;

    for (let r = rStart; r !== rEnd; r += dir === -1 ? -1 : 1) {
      for (let colOffset = 0; colOffset < 2; colOffset++) {
        const col = c - colOffset;
        if (!isFunction[r][col]) {
          let bit = 0;
          if (bitIndex < totalBits) {
            const byte = finalStream[Math.floor(bitIndex / 8)];
            bit = (byte >> (7 - (bitIndex % 8))) & 1;
            bitIndex++;
          }
          // Apply standard Mask 0 ((row + col) % 2 === 0)
          if ((r + col) % 2 === 0) {
            bit ^= 1;
          }
          matrix[r][col] = bit;
        }
      }
    }
    dir = -dir;
    c -= 2;
  }

  // Write Format Information (Error level L = 01, Mask 0 = 000 -> 01000)
  // Format string with BCH (15, 5) code for 01000 XOR 101010000010010 = 111011111000100
  const formatBits = [1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0];
  // Top-left
  const tlCoords: [number, number][] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
    [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  for (let i = 0; i < 15; i++) {
    const [r, col] = tlCoords[i];
    matrix[r][col] = formatBits[i];
  }
  // Bottom-left / Top-right
  for (let i = 0; i < 7; i++) {
    matrix[size - 1 - i][8] = formatBits[i];
  }
  for (let i = 7; i < 15; i++) {
    matrix[8][size - 15 + i] = formatBits[i];
  }

  return matrix.map((row) => row.map((v) => v === 1));
}

/**
 * Render the QR matrix to terminal ANSI block characters.
 * Uses half-block Unicode characters `▀` and `▄` to render 2 matrix rows per terminal line.
 */
export function renderQRTerminal(matrix: boolean[][]): string {
  const size = matrix.length;
  const border = 2; // Quiet zone border
  const fullSize = size + border * 2;
  const expanded: boolean[][] = Array.from({ length: fullSize }, () => Array(fullSize).fill(false));

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      expanded[r + border][c + border] = matrix[r][c];
    }
  }

  const lines: string[] = [];

  for (let r = 0; r < fullSize; r += 2) {
    let line = '';
    for (let c = 0; c < fullSize; c++) {
      const top = expanded[r][c];
      const bottom = r + 1 < fullSize ? expanded[r + 1][c] : false;

      // In dark terminal: black pixel is foreground black / background white or inverted.
      // Standard representation:
      // Dark on light:
      if (top && bottom) {
        line += '█';
      } else if (top && !bottom) {
        line += '▀';
      } else if (!top && bottom) {
        line += '▄';
      } else {
        line += ' ';
      }
    }
    lines.push(line);
  }

  return lines.join('\n');
}
