// utils/labelLanguages.js
// Pure-JS thermal label language encoders (TSPL, ZPL, EPL, SBPL) with byte-safe binary packing.

function encodeAscii(str) {
  const s = String(str || '');
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) {
    out[i] = s.charCodeAt(i) & 0xff;
  }
  return out;
}

function concatBytes(parts) {
  let total = 0;
  for (let i = 0; i < parts.length; i += 1) {
    total += parts[i].length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i += 1) {
    out.set(parts[i], offset);
    offset += parts[i].length;
  }
  return out;
}

export function uint8ArrayToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const CHUNK = 8192;
  let binary = '';
  for (let i = 0; i < u8.length; i += CHUNK) {
    const end = Math.min(i + CHUNK, u8.length);
    let slice = '';
    for (let j = i; j < end; j += 1) {
      slice += String.fromCharCode(u8[j]);
    }
    binary += slice;
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(u8).toString('base64');
  }
  throw new Error('Base64 encoding unavailable in this environment');
}

function normalizeOpts(opts = {}) {
  const widthMm = Number(opts?.widthMm) > 0 ? Number(opts.widthMm) : 50;
  const heightMm = Number(opts?.heightMm) > 0 ? Number(opts.heightMm) : 25;
  const dpi = Number(opts?.dpi) > 0 ? Number(opts.dpi) : 203;
  const gapMm = Number(opts?.gapMm) >= 0 && opts?.gapMm !== '' && opts?.gapMm !== null && opts?.gapMm !== undefined
    ? Number(opts.gapMm)
    : 2;
  const copies = Math.max(1, parseInt(opts?.copies, 10) || 1);
  return { widthMm, heightMm, dpi, gapMm, copies };
}

function packCanvasBitmap(canvas, blackIsOne) {
  if (!canvas || !canvas.width || !canvas.height) {
    throw new Error('Valid canvas with non-zero dimensions is required');
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable');
  }
  const w = canvas.width;
  const h = canvas.height;
  const data = ctx.getImageData(0, 0, w, h).data;
  const widthBytes = Math.ceil(w / 8);
  const packed = new Uint8Array(widthBytes * h);
  if (!blackIsOne) {
    packed.fill(0xff);
  }

  for (let y = 0; y < h; y += 1) {
    const rowOffset = y * widthBytes;
    for (let bx = 0; bx < widthBytes; bx += 1) {
      let byte = blackIsOne ? 0x00 : 0xff;
      for (let bit = 0; bit < 8; bit += 1) {
        const x = bx * 8 + bit;
        if (x < w) {
          const idx = (y * w + x) * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum < 180) {
            if (blackIsOne) {
              byte |= (0x80 >> bit);
            } else {
              byte &= ~(0x80 >> bit);
            }
          }
        }
      }
      packed[rowOffset + bx] = byte & 0xff;
    }
  }

  return { width: w, heightDots: h, widthBytes, packed };
}

export function canvasToTspl(canvas, opts = {}) {
  const { widthMm, heightMm, gapMm, copies } = normalizeOpts(opts);
  const { widthBytes, heightDots, packed } = packCanvasBitmap(canvas, false);
  const header = encodeAscii(
    `SIZE ${widthMm} mm,${heightMm} mm\r\n` +
    `GAP ${gapMm} mm,0 mm\r\n` +
    `DIRECTION 1\r\n` +
    `CLS\r\n` +
    `BITMAP 0,0,${widthBytes},${heightDots},0,`
  );
  const trailer = encodeAscii(`\r\nPRINT ${copies},1\r\n`);
  return concatBytes([header, packed, trailer]);
}

export function canvasToZpl(canvas, opts = {}) {
  const { copies } = normalizeOpts(opts);
  const { width, widthBytes, heightDots, packed } = packCanvasBitmap(canvas, true);
  const totalBytes = widthBytes * heightDots;
  let hexString = '';
  for (let i = 0; i < packed.length; i += 1) {
    hexString += packed[i].toString(16).padStart(2, '0').toUpperCase();
  }
  return encodeAscii(
    `^XA\n` +
    `^PW${width}\n` +
    `^LL${heightDots}\n` +
    `^FO0,0^GFA,${totalBytes},${totalBytes},${widthBytes},${hexString}\n` +
    `^PQ${copies}\n` +
    `^XZ\n`
  );
}

export function canvasToEpl(canvas, opts = {}) {
  const { dpi, gapMm, copies } = normalizeOpts(opts);
  const { width, widthBytes, heightDots, packed } = packCanvasBitmap(canvas, false);
  const gapDots = Math.round((gapMm * dpi) / 25.4);
  const header = encodeAscii(
    `N\n` +
    `q${width}\n` +
    `Q${heightDots},${gapDots}\n` +
    `GW0,0,${widthBytes},${heightDots},`
  );
  const trailer = encodeAscii(`\nP${copies}\n`);
  return concatBytes([header, packed, trailer]);
}

export function canvasToSbpl(canvas, opts = {}) {
  const { copies } = normalizeOpts(opts);
  const { widthBytes, heightDots, packed } = packCanvasBitmap(canvas, true);
  const wStr = String(widthBytes).padStart(4, '0');
  const hStr = String(heightDots).padStart(4, '0');
  const header = encodeAscii(`\x1bA\x1bV0000\x1bH0000\x1bGM${wStr}${hStr}`);
  const trailer = encodeAscii(`\x1bQ${copies}\x1bZ`);
  return concatBytes([header, packed, trailer]);
}

export function encodeLabelCanvas(canvas, protocol = 'TSPL', opts = {}) {
  const norm = String(protocol || 'TSPL').trim().toUpperCase();
  switch (norm) {
    case 'TSPL':
      return canvasToTspl(canvas, opts);
    case 'ZPL':
      return canvasToZpl(canvas, opts);
    case 'EPL':
      return canvasToEpl(canvas, opts);
    case 'SBPL':
      return canvasToSbpl(canvas, opts);
    default:
      throw new Error(`Unsupported label protocol: ${protocol}`);
  }
}
