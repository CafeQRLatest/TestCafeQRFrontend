// Cancelling an order writes the reason to both `remarks` and `description`,
// so the two are merged line by line to show each line only once.
export function mergeRemarksAndDescription(remarks, description) {
  const lines = (text) => String(text || '').split('\n').map((line) => line.trim()).filter(Boolean);
  const merged = lines(remarks);
  const shown = new Set(merged);
  return merged.concat(lines(description).filter((line) => !shown.has(line))).join('\n');
}
