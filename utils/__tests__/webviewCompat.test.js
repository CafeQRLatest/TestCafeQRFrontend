const fs = require('fs');
const path = require('path');

const FRONTEND_ROOT = path.resolve(__dirname, '../..');
const SOURCE_DIRS = ['components', 'pages', 'styles'];
const EXTS = new Set(['.js', '.jsx', '.ts', '.tsx', '.css']);

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (EXTS.has(path.extname(entry.name))) files.push(full);
  }
  return files;
}

const sourceFiles = SOURCE_DIRS.flatMap((dir) => walk(path.join(FRONTEND_ROOT, dir)));

describe('Android WebView CSS compatibility guards', () => {
  test('no CSS/JS inset shorthand declarations remain (breaks Chromium < 87)', () => {
    const hits = [];
    for (const file of sourceFiles) {
      const rel = path.relative(FRONTEND_ROOT, file);
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (/\binset\s*:/.test(line)) {
          hits.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });

  test('every dvh declaration has a vh fallback (supports Chromium < 108)', () => {
    const missing = [];
    for (const file of sourceFiles) {
      const rel = path.relative(FRONTEND_ROOT, file);
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (!/\b\d+(?:\.\d+)?dvh\b/.test(line)) return;
        const m = line.trim().match(/^([a-z-]+)\s*:\s*([^;]+);$/);
        if (m) {
          const prev = idx > 0 ? lines[idx - 1] : '';
          const prop = m[1];
          const hasVhFallback = new RegExp(`\\b${prop}\\s*:`).test(prev)
            && /\b\d+(?:\.\d+)?vh\b/.test(prev)
            && !/\bdvh\b/.test(prev);
          if (!hasVhFallback) {
            missing.push(`${rel}:${idx + 1}: ${line.trim()}`);
          }
        } else if (!/\b\d+(?:\.\d+)?vh\b/.test(line)) {
          missing.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
    expect(missing).toEqual([]);
  });
});
