/**
 * Gives new lines their kitchen identity, so they can be marked before they reach the server. `store`
 * belongs to one submission: a retry gets the same keys.
 */
export function addKitchenKeys(lines, store) {
  return lines.map((line, index) => {
    if (line.kitchenKey) return line;
    if (!store[index]) store[index] = newUuid();
    return { ...line, kitchenKey: store[index] };
  });
}

function newUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
