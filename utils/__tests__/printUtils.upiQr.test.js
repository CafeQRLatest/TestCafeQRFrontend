import { buildReceiptText } from '../printUtils';
import { buildUpiUri } from '../upiQrGenerator';

// Strip ESC/GS commands except printable data so we can assert on emitted QR payload text.
const hasUpiHeading = (s) => String(s).includes('SCAN & PAY VIA UPI');

describe('buildReceiptText strict branch-only UPI QR resolution', () => {
  const order = {
    orderNo: 'ORD-1042',
    items: [{ name: 'Al Faham BBQ', price: 150, quantity: 1, lineTotal: 150 }],
  };
  const bill = {
    invoiceNo: 'INV-2026-0000721-HQ',
    grandTotal: 158,
    totalAmount: 150,
    totalTax: 7.5,
    roundOffAmount: 0.5,
  };

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('PRINT_SHOW_UPI_QR', '1');
    localStorage.setItem('PRINT_UPI_ID', 'pnriyas50-1@okicici');
    localStorage.setItem('PRINT_UPI_PAYEE_NAME', 'Riyas Dummy Restaurant');
  });

  test('uses branch profile upi_id and upi_payee_name over stale localStorage', () => {
    const profile = {
      restaurant_name: 'The Daily Roast Cafe',
      upi_id: 'pnriyas50-1@oksbi',
      upi_payee_name: 'Riyas Dumy Restaurant',
      currency_code: 'INR',
      currency_decimals: 2,
    };
    const expectedUri = buildUpiUri({
      upiId: 'pnriyas50-1@oksbi',
      payeeName: 'Riyas Dumy Restaurant',
      amount: 158,
      billRef: 'INV-2026-0000721-HQ',
      note: 'Bill INV-2026-0000721-HQ',
      currencyCode: 'INR',
      currencyDecimals: 2,
    });

    const text = buildReceiptText(order, bill, profile);
    expect(hasUpiHeading(text)).toBe(true);
    expect(text).toContain(expectedUri);
    expect(text).not.toContain('pnriyas50-1@okicici');
    expect(text).not.toContain('Riyas%20Dummy%20Restaurant');
  });

  test('suppresses QR code when branch profile explicitly has empty upi_id even if localStorage and toggle are set', () => {
    const profile = {
      restaurant_name: 'The Daily Roast Cafe',
      upi_id: '',
      upi_payee_name: '',
      currency_code: 'INR',
      currency_decimals: 2,
    };

    const text = buildReceiptText(order, bill, profile);
    expect(hasUpiHeading(text)).toBe(false);
    expect(text).not.toContain('upi://pay');
    expect(text).not.toContain('pnriyas50-1@okicici');
  });

  test('falls back to localStorage only when restaurantProfile omits upi_id/upiId keys', () => {
    const profile = {
      restaurant_name: 'The Daily Roast Cafe',
      currency_code: 'INR',
      currency_decimals: 2,
    };

    const text = buildReceiptText(order, bill, profile);
    expect(hasUpiHeading(text)).toBe(true);
    expect(text).toContain('pa=pnriyas50-1%40okicici');
    expect(text).toContain('pn=Riyas%20Dummy%20Restaurant');
  });
});
