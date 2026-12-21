import axios from 'axios';
import Cookies from 'js-cookie';
import {
  cacheApiResponse,
  enqueueOfflineMutation,
  getCachedApiResponse,
  isOfflineCacheableGet,
  isOfflineQueueableMutation,
  isProbablyOfflineError,
} from './offlineStore';
import {
  getOfflineReasonFromError,
  isKnownOffline,
  isOfflineSyncConfigEnabled,
  markConnectionLost,
  markConnectionOnline,
} from './networkState';
import { getFrontendCookieOptions } from './cookieOptions';

export const getApiUrl = () => {
  let envUrl = process.env.NEXT_PUBLIC_API_URL;
  if (!envUrl) {
    if (typeof window !== 'undefined' && window.location) {
      const hostname = window.location.hostname;
      if (hostname && hostname !== 'localhost' && hostname !== '127.0.0.1') {
        if (/^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(hostname)) {
          return `http://${hostname}:8080`;
        }
        const isTestEnv = hostname.includes('test') || hostname.includes('staging');
        if (isTestEnv) {
          return 'https://test-api.cafeqr.in';
        }
        return 'https://app.cafeqr.in';
      }
    }
    envUrl = 'http://localhost:8080';
  }
  return envUrl.replace(/\/api\/?$/, '').replace(/\/+$/, '');
};

const api = axios.create({
  baseURL: getApiUrl(),
  withCredentials: true, 
});

// ── In-Flight Request Deduplication & Memory Cache for Static Metadata ──────
// Strictly restricted to idempotent, read-only metadata to prevent 15x request storms.
// POS V2, tables, orders, live sales, and print endpoints are STRICTLY EXCLUDED.
const staticMemoryCache = new Map();
const staticInFlightRequests = new Map();

export const invalidateStaticCache = (pattern) => {
  if (!pattern) {
    staticMemoryCache.clear();
    return;
  }
  for (const key of staticMemoryCache.keys()) {
    if (key.includes(pattern)) {
      staticMemoryCache.delete(key);
    }
  }
};

const isWhitelistedStaticGet = (url) => {
  if (!url || typeof url !== 'string') return false;
  const cleanUrl = url.split('?')[0];
  return (
    cleanUrl === '/api/v1/organizations' ||
    cleanUrl.startsWith('/api/v1/organizations/') ||
    cleanUrl === '/api/v1/configurations' ||
    cleanUrl.startsWith('/api/v1/configurations/branch/') ||
    cleanUrl === '/api/v1/subscription/status' ||
    cleanUrl === '/api/v1/users/menus' ||
    cleanUrl === '/api/v1/users/me' ||
    cleanUrl === '/api/v1/clients/me' ||
    cleanUrl === '/api/v1/terminals'
  );
};

const originalGet = api.get.bind(api);
api.get = function (url, config = {}) {
  // If explicitly requested to skip cache or not whitelisted, pass directly to originalGet
  if (config?.skipCache || !isWhitelistedStaticGet(url)) {
    return originalGet(url, config);
  }

  const cacheKey = `${url}:${JSON.stringify(config.params || {})}`;
  const now = Date.now();

  // 1. Check memory cache (60s TTL)
  const cached = staticMemoryCache.get(cacheKey);
  if (cached && now - cached.timestamp < 60000) {
    return Promise.resolve({
      ...cached.response,
      data: JSON.parse(JSON.stringify(cached.response.data)),
      fromMemoryCache: true
    });
  }

  // 2. In-flight request deduplication: reuse active pending promise
  if (staticInFlightRequests.has(cacheKey)) {
    return staticInFlightRequests.get(cacheKey).then(res => ({
      ...res,
      data: JSON.parse(JSON.stringify(res.data)),
      fromInFlightDedupe: true
    }));
  }

  const reqPromise = originalGet(url, config)
    .then(res => {
      if (res?.status >= 200 && res?.status < 300) {
        staticMemoryCache.set(cacheKey, { timestamp: Date.now(), response: res });
      }
      staticInFlightRequests.delete(cacheKey);
      return res;
    })
    .catch(err => {
      staticInFlightRequests.delete(cacheKey);
      throw err;
    });

  staticInFlightRequests.set(cacheKey, reqPromise);
  return reqPromise;
};

const AUTH_COOKIE_NAMES = [
  'access_token',
  'refresh_token',
  'userRole',
  'userEmail',
  'userId',
  'firstName',
  'lastName',
  'clientId',
  'clientName',
  'orgId',
  'orgName',
  'terminalId',
  'terminalName',
  'subscriptionStatus',
  'subscriptionExpiryDate',
  'country',
  'timezone',
];

const getHeaderVal = (name) => {
  let val = Cookies.get(name);
  if ((val === undefined || val === null || val === '') && typeof window !== 'undefined') {
    try {
      val = window.localStorage.getItem(name) || undefined;
    } catch (e) {}
  }
  return val;
};

const clearAuthCookies = () => {
  AUTH_COOKIE_NAMES.forEach((name) => {
    Cookies.remove(name, { path: '/' });
    if (typeof window !== 'undefined') {
      try { window.localStorage.removeItem(name); } catch (e) {}
    }
  });
};

const createOfflineCacheMissError = (config) => {
  const error = new Error('Offline data is not prepared on this device yet. Open this screen once while online.');
  error.code = 'OFFLINE_CACHE_MISS';
  error.offline = true;
  error.config = config;
  return error;
};

const createOfflineSkippedError = (config) => {
  const error = new Error('Connection is offline. Background request skipped.');
  error.code = 'OFFLINE_REQUEST_SKIPPED';
  error.offline = true;
  error.config = config;
  return error;
};

function generateUUID() {
  let d = new Date().getTime();
  let d2 = (typeof performance !== 'undefined' && performance.now && (performance.now() * 1000)) || 0;
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    let r = Math.random() * 16;
    if (d > 0) {
      r = (d + r) % 16 | 0;
      d = Math.floor(d / 16);
    } else {
      r = (d2 + r) % 16 | 0;
      d2 = Math.floor(d2 / 16);
    }
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

const createOfflineId = (prefix = 'offline') => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return generateUUID();
};

const createOfflineOrderNo = (id) => `OFFLINE-${String(id || '').replace(/[^a-zA-Z0-9]/g, '').slice(-8).toUpperCase() || Date.now()}`;

const buildOfflineMutationResponse = (config, queued) => {
  const payload = queued.payload && typeof queued.payload === 'object' ? queued.payload : {};
  
  let extractedId = null;
  const parts = String(queued.path || '').split('/');
  const ordersIndex = parts.indexOf('orders');
  const productsIndex = parts.indexOf('products');
  const tablesIndex = parts.indexOf('tables');
  const entityIndex = Math.max(ordersIndex, productsIndex, tablesIndex);
  if (entityIndex >= 0 && parts.length > entityIndex + 1) {
    const nextSegment = parts[entityIndex + 1];
    if (nextSegment && !['categories', 'uoms', 'variants', 'groups', 'options'].includes(nextSegment)) {
      extractedId = nextSegment;
    }
  }

  const offlineId = extractedId || payload.id || queued.offlineId || queued.id || createOfflineId();
  const createdAt = queued.createdAt || new Date().toISOString();
  const isOrderMutation = queued.entity === 'orders' || String(queued.path || '').includes('/orders');

  const data = {
    ...payload,
    id: offlineId,
    offlineOperationId: queued.id,
    offline: true,
    createdAt: payload.createdAt || createdAt,
    updatedAt: payload.updatedAt || createdAt,
  };

  if (isOrderMutation) {
    data.orderNo = payload.orderNo || createOfflineOrderNo(queued.id);
    data.invoiceNo = payload.invoiceNo || payload.offlineInvoiceNo;
    data.paymentNo = payload.paymentNo || payload.offlinePaymentNo;
    data.status = payload.status || 'PENDING_SYNC';
    data.syncStatus = 'QUEUED';
  }

  return {
    data: {
      success: true,
      message: 'Saved offline. This change will sync when internet returns.',
      data,
      offline: true,
    },
    status: 202,
    statusText: 'Accepted Offline',
    headers: {},
    config,
    request: null,
    offline: true,
  };
};

const installOfflineAdapterIfNeeded = async (config) => {
  if (!isKnownOffline()) {
    return config;
  }

  if (config.backgroundSync && !config.allowOfflineProbe) {
    config.adapter = async () => {
      throw createOfflineSkippedError(config);
    };
    return config;
  }

  if (isOfflineCacheableGet(config)) {
    const cached = await getCachedApiResponse(config).catch(() => null);
    config.adapter = async () => {
      if (cached) {
        return {
          data: cached.data,
          status: 200,
          statusText: 'OK (offline cache)',
          headers: {},
          config,
          request: null,
          offline: true,
          cachedAt: cached.cachedAt,
        };
      }

      throw createOfflineCacheMissError(config);
    };
    return config;
  }

  if (isOfflineQueueableMutation(config)) {
    const queued = await enqueueOfflineMutation(config);
    config.adapter = async () => buildOfflineMutationResponse(config, queued);
  }

  return config;
};

// Request interceptor: Attach context meta-data headers and Bearer token
api.interceptors.request.use(
  async (config) => {
    config.headers = config.headers || {};

    // Attach JWT access token as Authorization header
    const accessToken = getHeaderVal('access_token');
    if (accessToken) {
      config.headers['Authorization'] = `Bearer ${accessToken}`;
    }
    
    // Read context from cookies or localStorage fallback
    config.headers['X-Client-ID'] = getHeaderVal('clientId') || '0';
    // A per-screen branch filter scopes a request to a branch other than the header-selected one:
    // honour an explicit X-Org-ID header, or a UUID `orgId` query param (report screens send both
    // the filter and the data scope this way). Otherwise fall back to the active branch.
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const rawParamOrg = config.params ? (config.params.orgId || config.params.branchId) : null;
    // 'ALL' = super admin "All branches": send the global selection (X-Org-ID 0) and drop the param
    const allBranches = rawParamOrg === 'ALL';
    if (allBranches) {
      delete config.params.orgId;
      delete config.params.branchId;
      delete config.params.branch;
    }
    const paramOrg = typeof rawParamOrg === 'string' && uuidRe.test(rawParamOrg) ? rawParamOrg : null;
    config.headers['X-Org-ID'] = config.headers['X-Org-ID'] || (allBranches ? '0' : null) || paramOrg || getHeaderVal('orgId') || '0';
    config.headers['X-Terminal-ID'] = getHeaderVal('terminalId') || '0';
    config.headers['X-User-ID'] = getHeaderVal('userId') || '0';
    config.headers['X-User-Email'] = getHeaderVal('userEmail') || '';
    config.headers['X-User-Role'] = getHeaderVal('userRole') || '';
    config.headers['X-Client-Name'] = getHeaderVal('clientName') || '';
    config.headers['X-Org-Name'] = getHeaderVal('orgName') || '';
    config.headers['X-Terminal-Name'] = getHeaderVal('terminalName') || '';
    config.headers['X-Country'] = getHeaderVal('country') || '';

    console.log('[API Request]', config.method?.toUpperCase(), config.url, { hasToken: !!accessToken, email: config.headers['X-User-Email'] });

    return installOfflineAdapterIfNeeded(config);
  },
  (error) => Promise.reject(error)
);

let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, token = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });

  failedQueue = [];
};

/**
 * Enterprise-grade Response Interceptor
 * 
 * Handles 401 (Unauthorized) and 403 (Forbidden) responses by attempting
 * a silent token refresh using the HttpOnly refresh_token cookie.
 * 
 * Key features:
 * - Queues concurrent failed requests during refresh to avoid duplicate refreshes
 * - Retries all queued requests after a successful refresh
 * - Redirects to /login only if the refresh itself fails
 * - Skips refresh attempts for auth endpoints (to prevent infinite loops)
 */
api.interceptors.response.use(
  (response) => {
    if (!response.offline) {
      markConnectionOnline();
    }

    if (!response.offline) {
      cacheApiResponse(response.config, response.data).catch((error) => {
        console.warn('[Offline Cache] Unable to cache API response:', error?.message || error);
      });

      // Invalidate memory cache on successful mutation
      const method = String(response.config?.method || '').toUpperCase();
      const url = response.config?.url || '';
      if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
        if (url.includes('/configurations')) invalidateStaticCache('/configurations');
        if (url.includes('/organizations')) {
          invalidateStaticCache('/organizations');
          invalidateStaticCache('/configurations');
        }
        if (url.includes('/subscription')) invalidateStaticCache('/subscription');
        if (url.includes('/terminals')) invalidateStaticCache('/terminals');
        if (url.includes('/users')) invalidateStaticCache('/users');
      }

      // Synchronize localStorage configuration state on successful fetch or update
      if (url.includes('/api/v1/configurations') && response.data?.success && response.data?.data) {
        const d = response.data.data;
        if (typeof window !== 'undefined') {
          try {
            const m = {
              autoSyncEnabled: d.offlineSyncEnabled ?? false,
              syncInterval: d.offlineSyncInterval ?? 60,
              leaseBlockSize: d.offlineLeaseBlockSize ?? 100,
              failOpenPayments: d.offlineFailOpenPayments ?? false,
              localEncryption: d.offlineLocalEncryption ?? false,
              creditEnabled: d.creditEnabled ?? false
            };
            window.localStorage.setItem('cafeqr_offline_config', JSON.stringify(m));
          } catch (e) {
            console.error('[Offline Config Sync] Error writing offline config to localStorage:', e);
          }
        }
      }
    }

    return response;
  },
  async (error) => {
    if (error?.code === 'OFFLINE_REQUEST_SKIPPED') {
      return Promise.reject(error);
    }

    if (error?.code === 'OFFLINE_CACHE_MISS') {
      return Promise.reject(error);
    }

    const originalRequest = error.config;
    const status = error.response?.status;
    const offlineReason = getOfflineReasonFromError(error);

    if (error.response) {
      markConnectionOnline();
    }

    if (offlineReason) {
      markConnectionLost(offlineReason);
    }

    // Only attempt offline cache/queue fallback when offline sync is explicitly enabled.
    // This prevents orders from being silently queued into IndexedDB when the backend
    // is simply slow or busy (e.g. Render cold start) and the user has offline mode OFF.
    const offlineSyncEnabled = isOfflineSyncConfigEnabled();
    if (offlineSyncEnabled && isKnownOffline() && isProbablyOfflineError(error) && originalRequest) {
      const cached = await getCachedApiResponse(originalRequest).catch(() => null);
      if (cached) {
        return {
          data: cached.data,
          status: 200,
          statusText: 'OK (offline cache)',
          headers: {},
          config: originalRequest,
          request: error.request,
          offline: true,
          cachedAt: cached.cachedAt,
        };
      }

      if (isOfflineQueueableMutation(originalRequest)) {
        const queued = await enqueueOfflineMutation(originalRequest);
        if (queued) {
          return buildOfflineMutationResponse(originalRequest, queued);
        }
      }
    }

    // Background sync must never cause foreground auth redirect loops.
    if (status === 401 && (originalRequest?.skipAuthRedirect || originalRequest?.backgroundSync)) {
      return Promise.reject(error);
    }

    // Only attempt refresh for 401 and NOT for auth endpoints (prevents infinite loop)
    const isAuthEndpoint = originalRequest?.url?.includes('/api/v1/auth/');
    const isRefreshable = originalRequest
      && status === 401
      && !originalRequest._retry
      && !isAuthEndpoint
      && !originalRequest.skipAuthRedirect
      && !originalRequest.backgroundSync;

    if (!isRefreshable) {
      return Promise.reject(error);
    }

    // If already refreshing, queue this request
    if (isRefreshing) {
      return new Promise(function (resolve, reject) {
        failedQueue.push({ resolve, reject });
      })
        .then((newToken) => {
          if (newToken && originalRequest.headers) {
            originalRequest.headers['Authorization'] = `Bearer ${newToken}`;
          }
          return api(originalRequest);
        })
        .catch((err) => {
          return Promise.reject(err);
        });
    }

    originalRequest._retry = true;
    isRefreshing = true;

    try {
      // Attempt to refresh the token using the stored refresh_token (support localStorage fallback for native apps)
      const refreshToken = getHeaderVal('refresh_token');
      const baseUrl = getApiUrl().replace(/\/+$/, '');
      const refreshUrl = baseUrl.endsWith('/api') ? `${baseUrl}/v1/auth/refresh` : `${baseUrl}/api/v1/auth/refresh`;

      const refreshResponse = await axios.post(
        refreshUrl,
        {},
        { 
          withCredentials: true,
          headers: refreshToken ? { 'Authorization': `Bearer ${refreshToken}` } : {}
        }
      );

      // Store the new tokens from the response
      if (refreshResponse.data?.data?.accessToken) {
        const newAccess = refreshResponse.data.data.accessToken;
        const newRefresh = refreshResponse.data.data.refreshToken;
        const cookieOpts = getFrontendCookieOptions();
        
        Cookies.set('access_token', newAccess, cookieOpts);
        if (newRefresh) Cookies.set('refresh_token', newRefresh, cookieOpts);
        
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem('access_token', newAccess);
            if (newRefresh) window.localStorage.setItem('refresh_token', newRefresh);
          } catch (e) {}
        }

        if (originalRequest.headers) {
          originalRequest.headers['Authorization'] = `Bearer ${newAccess}`;
        }
        processQueue(null, newAccess);
        return api(originalRequest);
      }

      // Success: process queued requests
      processQueue(null);

      return api(originalRequest);
    } catch (refreshError) {
      processQueue(refreshError);
      
      // Refresh failed => session truly expired, redirect to login
      console.error('[Auth] Token refresh failed, redirecting to login:', refreshError?.response?.data?.message || refreshError.message);
      clearAuthCookies();

      if (
        typeof window !== 'undefined' &&
        window.location.pathname !== '/login' &&
        !window.location.pathname.startsWith('/founder')
      ) {
        window.location.href = '/login';
      }

      return Promise.reject(refreshError);
    } finally {
      isRefreshing = false;
    }
  }
);

export default api;
