import { byOrderTime } from '../kitchenStatus';

describe('byOrderTime', () => {
  const ids = (orders) => [...orders].sort(byOrderTime).map((o) => o.id);

  it('puts the newest order first and ignores later changes to an order', () => {
    const older = { id: 'older', orderDate: '2027-01-02T10:00:00', updatedAt: '2027-01-02T11:00:00' };
    const newer = { id: 'newer', orderDate: '2027-01-02T10:30:00', updatedAt: '2027-01-02T10:30:00' };

    expect(ids([older, newer])).toEqual(['newer', 'older']);
  });

  it('falls back to the created time, as queued orders have no order date', () => {
    expect(ids([{ id: 'a', createdAt: '2027-01-02T09:00:00' }, { id: 'b', createdAt: '2027-01-02T09:05:00' }])).toEqual(['b', 'a']);
  });
});
