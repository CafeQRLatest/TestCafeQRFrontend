import {
  canvasToTspl,
  canvasToZpl,
  canvasToEpl,
  canvasToSbpl,
  encodeLabelCanvas,
  uint8ArrayToBase64,
} from '../labelLanguages';

function makeCanvas(width, height, isBlackFn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const black = Boolean(isBlackFn(x, y));
      const v = black ? 0 : 255;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  return {
    width,
    height,
    getContext: (type) => (type === '2d' ? { getImageData: () => ({ data }) } : null),
  };
}

function bytesToLatin1(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 1) {
    s += String.fromCharCode(u8[i]);
  }
  return s;
}

describe('labelLanguages encoders', () => {
  // 10x2 canvas:
  // Row 0: x=0 black, x=1..9 white => 1-is-black bytes: [0x80, 0x00], 0-is-black bytes: [0x7F, 0xFF]
  // Row 1: x=1..7 black, x=0,8,9 white => 1-is-black bytes: [0x7F, 0x00], 0-is-black bytes: [0x80, 0xFF]
  // Notice 0x7F, 0x80, 0xFF explicitly exercise high-bit bytes (0x80..0xFF) without UTF-8 corruption.
  const canvas = makeCanvas(10, 2, (x, y) => {
    if (y === 0) return x === 0;
    return x >= 1 && x <= 7;
  });

  test('canvasToTspl emits header, binary-safe 0=black bitmap bytes, and PRINT trailer', () => {
    const out = canvasToTspl(canvas, { widthMm: 50, heightMm: 25, gapMm: 2, copies: 1 });
    expect(out).toBeInstanceOf(Uint8Array);

    const expectedHeader = 'SIZE 50 mm,25 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1\r\nCLS\r\nBITMAP 0,0,2,2,0,';
    const expectedTrailer = '\r\nPRINT 1,1\r\n';
    expect(out.length).toBe(expectedHeader.length + 4 + expectedTrailer.length);

    const rawStr = bytesToLatin1(out);
    expect(rawStr.startsWith(expectedHeader)).toBe(true);
    expect(rawStr.endsWith(expectedTrailer)).toBe(true);

    const bitmapBytes = Array.from(out.slice(expectedHeader.length, expectedHeader.length + 4));
    expect(bitmapBytes).toEqual([0x7f, 0xff, 0x80, 0xff]);
  });

  test('canvasToTspl respects custom dimensions, gap, and copies', () => {
    const out = canvasToTspl(canvas, { widthMm: 40, heightMm: 30, gapMm: 3, copies: 4 });
    const rawStr = bytesToLatin1(out);
    expect(rawStr).toContain('SIZE 40 mm,30 mm\r\n');
    expect(rawStr).toContain('GAP 3 mm,0 mm\r\n');
    expect(rawStr).toContain('\r\nPRINT 4,1\r\n');
  });

  test('canvasToZpl emits ^XA, ^PW, ^LL, ^GFA with 1=black hex, ^PQ, and ^XZ', () => {
    const out = canvasToZpl(canvas, { copies: 2 });
    const text = bytesToLatin1(out);
    expect(text).toBe(
      '^XA\n' +
      '^PW10\n' +
      '^LL2\n' +
      '^FO0,0^GFA,4,4,2,80007F00\n' +
      '^PQ2\n' +
      '^XZ\n'
    );
  });

  test('canvasToEpl emits N, q, Q, GW0,0 with 0=black raw bytes, and P<copies>', () => {
    const out = canvasToEpl(canvas, { dpi: 203, gapMm: 2, copies: 3 });
    const expectedGapDots = Math.round((2 * 203) / 25.4); // 16
    const expectedHeader = `N\nq10\nQ2,${expectedGapDots}\nGW0,0,2,2,`;
    const expectedTrailer = '\nP3\n';

    expect(out.length).toBe(expectedHeader.length + 4 + expectedTrailer.length);
    const rawStr = bytesToLatin1(out);
    expect(rawStr.startsWith(expectedHeader)).toBe(true);
    expect(rawStr.endsWith(expectedTrailer)).toBe(true);

    const bitmapBytes = Array.from(out.slice(expectedHeader.length, expectedHeader.length + 4));
    expect(bitmapBytes).toEqual([0x7f, 0xff, 0x80, 0xff]);
  });

  test('canvasToSbpl emits ESC A header, 1=black raster bytes, and ESC Q<copies> ESC Z trailer', () => {
    const out = canvasToSbpl(canvas, { copies: 1 });
    const expectedHeader = '\x1bA\x1bV0000\x1bH0000\x1bGM00020002';
    const expectedTrailer = '\x1bQ1\x1bZ';

    expect(out.length).toBe(expectedHeader.length + 4 + expectedTrailer.length);
    const rawStr = bytesToLatin1(out);
    expect(rawStr.startsWith(expectedHeader)).toBe(true);
    expect(rawStr.endsWith(expectedTrailer)).toBe(true);

    const bitmapBytes = Array.from(out.slice(expectedHeader.length, expectedHeader.length + 4));
    expect(bitmapBytes).toEqual([0x80, 0x00, 0x7f, 0x00]);
  });

  test('encodeLabelCanvas dispatches supported protocols case-insensitively and rejects unknown protocols', () => {
    expect(encodeLabelCanvas(canvas, 'tspl')).toEqual(canvasToTspl(canvas));
    expect(encodeLabelCanvas(canvas, 'ZPL', { copies: 2 })).toEqual(canvasToZpl(canvas, { copies: 2 }));
    expect(encodeLabelCanvas(canvas, 'epl')).toEqual(canvasToEpl(canvas));
    expect(encodeLabelCanvas(canvas, 'SBPL')).toEqual(canvasToSbpl(canvas));
    expect(() => encodeLabelCanvas(canvas, 'ESC_UNKNOWN')).toThrow(/Unsupported label protocol/i);
  });

  test('encodeLabelCanvas throws on invalid canvas dimensions or missing 2d context', () => {
    expect(() => encodeLabelCanvas({ width: 0, height: 10, getContext: () => ({}) }, 'TSPL')).toThrow();
    expect(() => encodeLabelCanvas({ width: 8, height: 8, getContext: () => null }, 'ZPL')).toThrow();
  });

  test('uint8ArrayToBase64 encodes binary bytes and large payloads (> 8192 bytes) accurately', () => {
    const small = new Uint8Array([0x00, 0x7f, 0x80, 0xff, 0x41]);
    expect(uint8ArrayToBase64(small)).toBe(Buffer.from(small).toString('base64'));

    const large = new Uint8Array(20000);
    for (let i = 0; i < large.length; i += 1) {
      large[i] = i & 0xff;
    }
    expect(uint8ArrayToBase64(large)).toBe(Buffer.from(large).toString('base64'));
  });
});
