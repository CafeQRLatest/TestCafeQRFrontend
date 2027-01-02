import { carriedLoyalty, redeemedOn } from '../carriedLoyalty';

const order = { customerId: 'c1', redeemPoints: 100, loyaltyAmount: 10 };

describe('carriedLoyalty', () => {
  it('keeps the discount already redeemed on the order', () => {
    expect(carriedLoyalty(order, { customerId: 'c1' })).toEqual({ points: 100, amount: 10 });
  });

  it('keeps it while the customer is still being looked up', () => {
    expect(carriedLoyalty(order, { customerId: null })).toEqual({ points: 100, amount: 10 });
  });

  it('is nothing for another customer, a removed customer, or credit', () => {
    expect(carriedLoyalty(order, { customerId: 'c2' })).toBeNull();
    expect(carriedLoyalty(order, { customerId: null, customerRemoved: true })).toBeNull();
    expect(carriedLoyalty(order, { customerId: 'c1', isCredit: true })).toBeNull();
  });

  it('is nothing when no points were redeemed', () => {
    expect(carriedLoyalty({ customerId: 'c1' }, { customerId: 'c1' })).toBeNull();
    expect(carriedLoyalty(null, {})).toBeNull();
  });
});

describe('redeemedOn', () => {
  it('takes the redeemed points from the full order when the list row has none', () => {
    const row = { id: 'o1' };
    const full = { customerId: 'c1', redeemPoints: 100, loyaltyAmount: 10 };
    expect(carriedLoyalty({ ...row, ...redeemedOn(full, row) }, { customerId: 'c1' }))
      .toEqual({ points: 100, amount: 10 });
  });

  it('keeps what the row had when the full order could not be loaded', () => {
    expect(redeemedOn(null, { customerId: 'c1', redeemPoints: 5, loyaltyAmount: 1 }))
      .toEqual({ customerId: 'c1', redeemPoints: 5, loyaltyAmount: 1 });
  });
});
