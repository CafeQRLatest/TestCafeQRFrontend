/**
 * Display label for a table selection made before the order exists,
 * e.g. { tableNumber: 'T4', additionalTables: [{ tableNumber: 'T5' }] } -> 'T4 + T5'.
 * Once an order exists, prefer the server's tableLabel (see normalizeOrder).
 */
export function selectedTablesLabel(initialTable) {
  if (!initialTable) return '';
  return [initialTable.tableNumber, ...(initialTable.additionalTables || []).map(t => t && t.tableNumber)]
    .filter(Boolean)
    .join(' + ');
}

/**
 * Short label for the table cubes: a bare number gets a "T" prefix ("4" -> "T4"); anything else
 * (already "T4", or a combined "T4 + T5" / "4 + 5") is shown as-is so we never print "TT4".
 */
export function cubeTableLabel(label) {
  const text = String(label ?? '').trim();
  if (!text) return '';
  return /^\d+$/.test(text) ? `T${text}` : text;
}
