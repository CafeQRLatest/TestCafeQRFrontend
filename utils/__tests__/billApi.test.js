/**
 * @jest-environment jsdom
 */
import { renderHook, waitFor } from '@testing-library/react';

jest.mock('../api', () => ({ __esModule: true, default: { post: jest.fn() } }));

import api from '../api';
import { previewBill, settleBill, printBill, useBillQuote } from '../billApi';

beforeEach(() => api.post.mockReset());

describe('bill calls', () => {
  it('are never queued for later: a merged bill is online only', async () => {
    api.post.mockResolvedValue({ data: { data: { total: 1 } } });
    await previewBill(['a', 'b']);
    await settleBill({ orderIds: ['a', 'b'] }, 'key-1');
    await printBill({ billGroupId: 'b1' });
    api.post.mock.calls.forEach(([, , config]) => expect(config.skipOfflineQueue).toBe(true));
    expect(api.post.mock.calls[1][2].headers['Idempotency-Key']).toBe('key-1');
  });

  it('treats a saved-offline answer as a failure, not a settled bill', async () => {
    api.post.mockResolvedValue({ offline: true, data: { data: {} } });
    await expect(settleBill({}, 'k')).rejects.toThrow(/online/i);
  });
});

describe('useBillQuote', () => {
  it('uses the combined total until a discount is entered, then the server figure', async () => {
    const quote = jest.fn().mockResolvedValue(150.02);
    const { result, rerender } = renderHook(({ discount }) => useBillQuote(160, discount, quote), { initialProps: { discount: 0 } });
    expect(result.current).toEqual({ total: 160, pending: false, error: '' });
    expect(quote).not.toHaveBeenCalled();

    rerender({ discount: 10 });
    expect(result.current.pending).toBe(true);
    await waitFor(() => expect(result.current).toEqual({ total: 150.02, pending: false, error: '' }));
    expect(quote).toHaveBeenCalledWith(10);
  });

  it('stays pending and reports why when the server cannot price the discount', async () => {
    const quote = jest.fn().mockRejectedValue({ response: { data: { message: 'Order changed' } } });
    const { result } = renderHook(() => useBillQuote(160, 10, quote));
    await waitFor(() => expect(result.current.error).toBe('Order changed'));
    expect(result.current.pending).toBe(true);
  });
});
