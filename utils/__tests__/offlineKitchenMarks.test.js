import { getQueuedOfflineOrders } from '../offlineStore';

// Just enough IndexedDB for the queue to be read.
function fakeIndexedDb(records) {
  const request = (result) => {
    const req = { result };
    setTimeout(() => req.onsuccess?.({ target: req }));
    return req;
  };
  const db = {
    objectStoreNames: { contains: () => true },
    close: () => {},
    transaction: () => {
      const tx = { objectStore: () => ({ getAll: () => request(records) }) };
      setTimeout(() => tx.oncomplete?.(), 5);
      return tx;
    },
  };
  return { open: () => request(db) };
}

const record = (id, method, path, payload) => ({
  id, method, path, payload, entity: 'orders', status: 'PENDING', createdAt: '2027-01-01T10:00:00Z',
});

it('does not list a queued kitchen mark as an offline order', async () => {
  window.indexedDB = fakeIndexedDb([
    record('new-order', 'POST', '/api/v1/orders', { lines: [] }),
    record('mark', 'POST', '/api/v1/orders/o1/kitchen-ready', { keys: ['a'], ready: true }),
  ]);

  const orders = await getQueuedOfflineOrders();

  expect(orders.map((order) => order.offlineOperationId)).toEqual(['new-order']);
});
