import { renderHook, act, waitFor } from '@testing-library/react';
import usePosChannelProducts, { MAX_PAGES, PAGE_LIMIT } from '../usePosChannelProducts';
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
    expect(fetchPosProducts.mock.calls[0][0]).toEqual({ channel: 'TABLE', limit: 100 });
    expect(fetchPosProducts.mock.calls[1][0]).toEqual({ channel: 'TABLE', limit: 100, cursor: 'c1' });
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
    expect(fetchPosProducts.mock.calls[1][0]).toEqual({ channel: 'DELIVERY', limit: 100 });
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

  test('requests the server maximum of 100 products per page', () => {
    expect(PAGE_LIMIT).toBe(100);
  });

  test('covers a 10,000-product catalogue at 100 per page', async () => {
    let n = 0;
    fetchPosProducts.mockImplementation(async () => {
      const page = n++;
      const items = Array.from({ length: 100 }, (_, i) => ({ id: `p${page * 100 + i}`, name: `P${page * 100 + i}` }));
      const hasMore = page < 99;
      return { items, nextCursor: hasMore ? `c${page + 1}` : null, hasMore };
    });
    const { result } = renderHook(() =>
      usePosChannelProducts({ channel: 'TABLE', bootstrapProducts: BOOT })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchPosProducts).toHaveBeenCalledTimes(100);
    expect(result.current.products).toHaveLength(10000);
  });

  test('a runaway cursor stops at the page cap, which still covers 10,000 products', async () => {
    fetchPosProducts.mockImplementation(async (params) => ({
      items: [{ id: `x-${params.cursor || 0}` }],
      nextCursor: `${Number(params.cursor || 0) + 1}`,
      hasMore: true,
    }));
    const { result } = renderHook(() =>
      usePosChannelProducts({ channel: 'TABLE', bootstrapProducts: BOOT })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(MAX_PAGES * PAGE_LIMIT).toBeGreaterThan(10000);
    expect(MAX_PAGES).toBeLessThanOrEqual(120);
    expect(fetchPosProducts).toHaveBeenCalledTimes(MAX_PAGES);
  });

  test('on fetch error falls back to the bootstrap list and logs a warning', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    fetchPosProducts.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() =>
      usePosChannelProducts({ channel: 'DELIVERY', bootstrapProducts: BOOT })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.products).toBe(BOOT);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test('sorts the channel list like the bootstrap list (numeric, case-insensitive)', async () => {
    fetchPosProducts.mockResolvedValueOnce({
      items: [{ id: '3', name: 'Tea 10' }, { id: '1', name: 'tea 2' }, { id: '2', name: 'Coffee' }],
      nextCursor: null,
      hasMore: false,
    });
    const { result } = renderHook(() =>
      usePosChannelProducts({ channel: 'TABLE', bootstrapProducts: BOOT })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.products.map((p) => p.name)).toEqual(['Coffee', 'tea 2', 'Tea 10']);
  });
});
