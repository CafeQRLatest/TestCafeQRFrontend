import { useState, useEffect, useRef, useCallback } from 'react';
import { fetchPosProducts } from '../services/posSaleApi';

// Safety cap so a misbehaving cursor can never loop forever (100 pages x 50 = 5000 products).
const MAX_PAGES = 100;

/**
 * Channel-aware POS product list.
 *
 * sales-screen-details always bootstraps the TAKEAWAY list, so for TAKEAWAY the
 * bootstrap products are used as-is. For any other channel (TABLE, DELIVERY) the
 * bootstrap list must not be shown: the full list for that channel is fetched via
 * GET /pos/sale/products?channel=... following the cursor, and it is refetched
 * whenever the channel changes. A request token discards responses that belong to
 * a previous channel, and the in-flight request is aborted on change/unmount.
 */
export default function usePosChannelProducts({ channel, bootstrapProducts }) {
  const useBootstrap = !channel || channel === 'TAKEAWAY';
  const [fetched, setFetched] = useState({ channel: null, items: [] });
  const [loading, setLoading] = useState(!useBootstrap);
  const [reloadKey, setReloadKey] = useState(0);
  const tokenRef = useRef(0);

  useEffect(() => {
    const token = ++tokenRef.current; // invalidates every earlier request
    if (useBootstrap) {
      setLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    const isCurrent = () => tokenRef.current === token;
    setLoading(true);

    (async () => {
      try {
        const all = [];
        let cursor = null;
        for (let page = 0; page < MAX_PAGES; page++) {
          const params = cursor ? { channel, cursor } : { channel };
          const result = await fetchPosProducts(params, { signal: controller.signal });
          if (!isCurrent()) return;
          all.push(...(result?.items || []));
          if (!result?.hasMore || !result?.nextCursor) break;
          cursor = result.nextCursor;
        }
        setFetched({ channel, items: all });
      } catch (err) {
        if (!isCurrent() || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
        console.warn(`Failed to load POS products for channel ${channel}:`, err);
        setFetched({ channel, items: [] });
      } finally {
        if (isCurrent()) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [channel, useBootstrap, reloadKey]);

  const refetch = useCallback(() => setReloadKey((k) => k + 1), []);

  let products;
  if (useBootstrap) {
    products = bootstrapProducts;
  } else if (fetched.channel === channel) {
    products = fetched.items;
  } else {
    products = []; // never expose another channel's list while the new one loads
  }

  return { products, loading: useBootstrap ? false : loading, refetch };
}
