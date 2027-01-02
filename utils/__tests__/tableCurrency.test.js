import { tableCurrency } from '../tableCurrency';

describe('tableCurrency', () => {
  it('takes symbol and decimals from the public table data', () => {
    expect(tableCurrency({ currencySymbol: 'KD', currencyDecimalPlaces: 3 })).toEqual({ symbol: 'KD', decimals: 3 });
  });

  it('keeps a currency with no decimals at zero', () => {
    expect(tableCurrency({ currencySymbol: '¥', currencyDecimalPlaces: 0 }).decimals).toBe(0);
  });

  it('shows the currency code when no symbol is set', () => {
    expect(tableCurrency({ currencySymbol: '', currencyCode: 'BHD', currencyDecimalPlaces: 3 }).symbol).toBe('BHD ');
  });

  it('uses two decimals and no symbol until the table has loaded', () => {
    expect(tableCurrency(null)).toEqual({ symbol: '', decimals: 2 });
  });
});
