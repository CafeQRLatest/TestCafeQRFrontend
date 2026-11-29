import { renderHook, act, waitFor } from '@testing-library/react';
import usePosChannelProducts from '../usePosChannelProducts';
import { fetchPosProducts } from '../../services/posSaleApi';

jest.mock('../../services/posSaleApi', () => ({
  fetchPosProducts: jest.fn(),
}));

const BOOT = [{ id: 'b1', name: 'Boot' }];

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

describe('usePosChannelProducts', () => {
  beforeEach(() => jest.clearAllMocks());

  test('TAKEAWAY uses the bootstrap list and never fetches', () => {
    const { result } = renderHook(() =>
      usePosChannelProducts({ channel: 'TAKEAWAY', bootstrapProducts: BOOT, enabled: true })
    );
    expect(result.current.products).toBe(BOOT);
    expect(fetchPosProducts).not.toHaveBeenCalled();
  });

  test('TABLE fetches with the channel, following the cursor across pages', async () => {
    fetchPosProducts
      .mockResolvedValueOnce({ items: [{ id: 'a' }], nextCursor: 'c1', hasMore: true })
      .mockResolvedValueOnce({ items: [{ id: 'b' }], nextCursor: null, hasMore: false });
    const { result } = renderHook(() =>
      usePosChannelProducts({ channel: 'TABLE', bootstrapProducts: BOOT, enabled: true })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchPosProducts.mock.calls[0][0]).toEqual({ channel: 'TABLE' });
    expect(fetchPosProducts.mock.calls[1][0]).toEqual({ channel: 'TABLE', cursor: 'c1' });
    expect(result.current.products.map((p) => p.id)).toEqual(['a', 'b']);
  });

  test('does not show bootstrap products for a non-TAKEAWAY channel while loading', () => {
    fetchPosProducts.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() =>
      usePosChannelProducts({ channel: 'DELIVERY', bootstrapProducts: BOOT, enabled: true })
    );
    expect(result.current.products).toEqual([]);
    expect(result.current.loading).toBe(true);
  });

  test('switching channel refetches and discards the stale response', async () => {
    const tableReq = deferred();
    fetchPosProducts
      .mockReturnValueOnce(tableReq.promise)
      .mockResolvedValueOnce({ items: [{ id: 'delivery-1' }], nextCursor: null, hasMore: false });
    const { result, rerender } = renderHook(
      ({ channel }) => usePosChannelProducts({ channel, bootstrapProducts: BOOT, enabled: true }),
      { initialProps: { channel: 'TABLE' } }
    );
    rerender({ channel: 'DELIVERY' });
    await waitFor(() => expect(result.current.products.map((p) => p.id)).toEqual(['delivery-1']));
    await act(async () => {
      tableReq.resolve({ items: [{ id: 'table-1' }], nextCursor: null, hasMore: false });
    });
    expect(result.current.products.map((p) => p.id)).toEqual(['delivery-1']);
    expect(fetchPosProducts.mock.calls[1][0]).toEqual({ channel: 'DELIVERY' });
  });

  test('switching back to TAKEAWAY returns the bootstrap list', async () => {
    fetchPosProducts.mockResolvedValue({ items: [{ id: 'a' }], nextCursor: null, hasMore: false });
    const { result, rerender } = renderHook(
      ({ channel }) => usePosChannelProducts({ channel, bootstrapProducts: BOOT, enabled: true }),
      { initialProps: { channel: 'TABLE' } }
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender({ channel: 'TAKEAWAY' });
    expect(result.current.products).toBe(BOOT);
  });

  test('refetch() reloads the current channel list', async () => {
    fetchPosProducts
      .mockResolvedValueOnce({ items: [{ id: 'a' }], nextCursor: null, hasMore: false })
      .mockResolvedValueOnce({ items: [{ id: 'a2' }], nextCursor: null, hasMore: false });
    const { result } = renderHook(() =>
      usePosChannelProducts({ channel: 'TABLE', bootstrapProducts: BOOT, enabled: true })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.products.map((p) => p.id)).toEqual(['a2']));
  });
});
