/**
 * Registers an order in a table -> order lookup map under its primary table AND every joined
 * (linkedTables) table, so a secondary table of a combined order is not mistaken for a free table.
 * Existing entries are not overridden. With `expand`, also adds lower-case / "t4" / "table 4" variants
 * (used by the cashier table picker, which matches loosely).
 */
export function registerOrderTableKeys(map, order, { expand = false } = {}) {
  if (!map || !order) return map;
  const set = (key) => {
    if (key == null) return;
    const raw = String(key).trim();
    if (raw && !map.has(raw)) map.set(raw, order);
  };
  const add = (id, number) => {
    if (id != null && id !== '') {
      set(id);
      if (expand) set(String(id).trim().toLowerCase());
    }
    if (number != null && number !== '') {
      set(number);
      if (expand) {
        const lower = String(number).trim().toLowerCase();
        set(lower);
        const stripped = lower.replace(/^(table\s*|t)/i, '').trim();
        if (stripped) {
          set(stripped);
          set(`t${stripped}`);
          set(`table ${stripped}`);
        }
      }
    }
  };
  add(order.tableId ?? order.table_id, order.tableNumber ?? order.table_number);
  const linked = Array.isArray(order.linkedTables) ? order.linkedTables : (Array.isArray(order.linked_tables) ? order.linked_tables : []);
  linked.forEach((t) => t && add(t.id, t.tableNumber ?? t.table_number));
  return map;
}
