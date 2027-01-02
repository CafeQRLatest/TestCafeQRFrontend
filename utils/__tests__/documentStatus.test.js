import { isInvoiceVoid, isPaymentVoid } from '../documentStatus';

describe('isInvoiceVoid', () => {
  it('is void for the invoice of a cancelled sale, before the invoice has loaded', () => {
    expect(isInvoiceVoid({ orderStatus: 'CANCELLED', paymentStatus: 'VOID' }, null)).toBe(true);
  });

  it('is void when the invoice itself is voided', () => {
    expect(isInvoiceVoid({ paymentStatus: 'PAID' }, { status: 'VOID', docStatus: 'VOIDED' })).toBe(true);
  });

  it('keeps a paid bill of a cancelled purchase, which is not voided', () => {
    expect(isInvoiceVoid({ orderStatus: 'CANCELLED', paymentStatus: 'PAID' }, { status: 'PAID' })).toBe(false);
  });

  it('is not void for an ordinary unpaid invoice', () => {
    expect(isInvoiceVoid({ paymentStatus: 'PENDING' }, { docStatus: 'COMPLETED' })).toBe(false);
  });
});

describe('isPaymentVoid', () => {
  it('is void for a voided or inactive payment', () => {
    expect(isPaymentVoid({ docStatus: 'VOIDED' })).toBe(true);
    expect(isPaymentVoid({ isactive: 'N' })).toBe(true);
  });

  it('is not void for an active payment, such as a receipt kept as customer credit', () => {
    expect(isPaymentVoid({ referenceNo: 'REC-1', amount: 10 })).toBe(false);
  });
});
