jest.mock('../../context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../utils/api', () => ({ __esModule: true, default: {} }));
jest.mock('../useCurrencySymbol', () => ({ useCurrencySymbol: jest.fn() }));
jest.mock('../useCurrencyConfig', () => ({ useCurrencyDecimals: jest.fn() }));

import { blankPO } from '../usePurchaseOrders';
import { businessTimeToUtc, utcToBusinessLocal } from '../../utils/timezoneUtils';

describe('PO date round trip (payload <-> load)', () => {
  test('business-local string converts to the true UTC instant', () => {
    expect(businessTimeToUtc('2026-11-30T05:00', 'Asia/Kolkata')).toBe('2026-11-29T23:30:00.000Z');
    expect(businessTimeToUtc('2026-11-29T14:00', 'Asia/Dubai')).toBe('2026-11-29T10:00:00.000Z');
  });

  test('UTC instant converts back to business-local string', () => {
    expect(utcToBusinessLocal('2026-11-29T23:30:00Z', 'Asia/Kolkata')).toBe('2026-11-30T05:00');
    expect(utcToBusinessLocal('2026-11-29T10:00:00Z', 'Africa/Johannesburg')).toBe('2026-11-29T12:00');
    expect(utcToBusinessLocal('not a date', 'Asia/Dubai')).toBe('');
  });

  test('round trip is lossless', () => {
    const local = '2026-03-15T09:45';
    expect(utcToBusinessLocal(businessTimeToUtc(local, 'Asia/Riyadh'), 'Asia/Riyadh')).toBe(local);
  });
});

describe('blankPO order date', () => {
  afterEach(() => jest.useRealTimers());

  test('uses the business timezone, not UTC', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-29T23:30:00Z'));
    // Asia/Kolkata is UTC+5:30 -> 2026-11-30 05:00 local
    const po = blankPO('Asia/Kolkata');
    expect(po.orderDate).toBe('2026-11-30T05:00');
    expect(po.expectedDate).toBe('2026-11-30T05:00');
  });

  test('differs between timezones for the same instant', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-29T10:00:00Z'));
    expect(blankPO('Africa/Johannesburg').orderDate).toBe('2026-11-29T12:00');
    expect(blankPO('Asia/Dubai').orderDate).toBe('2026-11-29T14:00');
  });

  test('falls back to a valid datetime-local string without a timezone', () => {
    expect(blankPO().orderDate).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });
});
