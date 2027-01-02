import { qrBill } from '../qrBill';

describe('qrBill', () => {
  const quote = { key: 'p1:2', total: 21 };

  it('shows the server total and the tax added on top', () => {
    expect(qrBill(quote, 'p1:2', 20)).toEqual({ total: 21, tax: 1, confirmed: true });
  });

  it('adds no tax line when prices already include it', () => {
    expect(qrBill({ key: 'p1:2', total: 20 }, 'p1:2', 20)).toEqual({ total: 20, tax: 0, confirmed: true });
  });

  it('ignores a quote for an older cart', () => {
    expect(qrBill(quote, 'p1:3', 30)).toEqual({ total: 30, tax: 0, confirmed: false });
    expect(qrBill(null, 'p1:3', 30)).toEqual({ total: 30, tax: 0, confirmed: false });
  });
});
