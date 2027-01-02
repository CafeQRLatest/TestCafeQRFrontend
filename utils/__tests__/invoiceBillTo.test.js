import { billToRows, drawBillTo } from '../invoiceBillTo';

// Wraps at 2 characters per mm, enough to test layout without fonts.
function fakeDoc() {
  const drawn = [];
  return {
    drawn,
    setFont: () => {},
    setFontSize: () => {},
    setTextColor: () => {},
    splitTextToSize: (text, width) => String(text).match(new RegExp(`.{1,${Math.floor(width * 2)}}`, 'g')) || [],
    text: (value, x, y) => drawn.push({ value, x, y }),
  };
}

const full = {
  name: 'Test Traders',
  phone: '9000000000',
  address: '12 Sample Street, Example Nagar, Near the Old Bus Stand, Test City 600001',
  gstin: 'TESTTAXID123',
  email: 'accounts@example.test',
  loyaltyPoints: null,
};

describe('Bill To block', () => {
  test('gives every customer detail its own line, with the address in full', () => {
    const texts = billToRows(full, { taxIdLabel: 'GSTIN' }).map((row) => row.text);
    expect(texts).toEqual([
      'Test Traders',
      'Ph: 9000000000',
      full.address,
      'Email: accounts@example.test',
      'GSTIN: TESTTAXID123',
    ]);
  });

  test('puts the tax number directly above the loyalty points', () => {
    const texts = billToRows({ ...full }, { taxIdLabel: 'GSTIN', loyaltyPoints: 4 }).map((row) => row.text);
    expect(texts.slice(-2)).toEqual(['GSTIN: TESTTAXID123', 'Loyalty Points: 4 pts']);
  });

  test('uses the tax label of the business and skips what is missing', () => {
    const texts = billToRows({ phone: '9000000000', gstin: 'X1' }, { taxIdLabel: 'TRN' }).map((row) => row.text);
    expect(texts).toEqual(['9000000000', 'TRN: X1']);
    expect(billToRows({}, { taxIdLabel: 'TRN' })).toEqual([]);
  });

  test('wraps long values and moves later lines down, reporting the height used', () => {
    const doc = fakeDoc();
    const height = drawBillTo(doc, billToRows(full, { taxIdLabel: 'GSTIN' }), 100, 20, 30);
    const address = doc.drawn.find((d) => d.value.length > 1 && d.value[0].startsWith('12 Sample'));
    expect(address.value.join('')).toBe(full.address);
    const ys = doc.drawn.map((d) => d.y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
    expect(doc.drawn[doc.drawn.indexOf(address) + 1].y).toBeGreaterThanOrEqual(address.y + address.value.length * 3.5);
    expect(height).toBeGreaterThan(ys[ys.length - 1] - 20);
  });
});
