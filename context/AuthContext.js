import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import Cookies from 'js-cookie';
import { useRouter } from 'next/router';
import api from '../utils/api';
import { getFrontendCookieOptions } from '../utils/cookieOptions';
import { resetPaymentTypesCache } from '../services/paymentApi';
import { invalidatePrintTemplateCache } from '../utils/printTemplateSync';

const AuthContext = createContext();

const getStorageItem = (key) => {
  let val = Cookies.get(key);
  if ((val === undefined || val === null || val === '') && typeof window !== 'undefined') {
    try {
      val = window.localStorage.getItem(key) || undefined;
    } catch (e) {}
  }
  return val;
};

const setStorageItem = (key, val, options) => {
  if (val !== undefined && val !== null) {
    const valStr = typeof val === 'string' ? val : JSON.stringify(val);
    Cookies.set(key, valStr, options);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(key, valStr);
      } catch (e) {}
    }
  }
};

const removeStorageItem = (key, options) => {
  Cookies.remove(key, options);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(key);
    } catch (e) {}
  }
};

export const AuthProvider = ({ children }) => {
  const [userRole, setUserRole] = useState(null);
  const [email, setEmail] = useState(null);
  const [firstName, setFirstName] = useState(null);
  const [lastName, setLastName] = useState(null);
  const [subscriptionStatus, setSubscriptionStatus] = useState(null);
  const [subscriptionExpiryDate, setSubscriptionExpiryDate] = useState(null);
  const [orgId, setOrgId] = useState(null);
  const [orgName, setOrgName] = useState(null);
  const [clientId, setClientId] = useState(null);
  const [clientName, setClientName] = useState(null);
  const [terminalId, setTerminalId] = useState(null);
  const [terminalName, setTerminalName] = useState(null);
  const [userId, setUserId] = useState(null);
  const [country, setCountry] = useState(null);
  const [timezone, setTimezone] = useState(null);
  const [posType, setPosType] = useState(null);
  const [loading, setLoading] = useState(true);
  const [assignedMenus, setAssignedMenus] = useState([]);
  const [menusLoading, setMenusLoading] = useState(true);
  const [canCancelOrder, setCanCancelOrder] = useState(true);
  const [canDeleteOrderItem, setCanDeleteOrderItem] = useState(true);
  const [canDecrementOrderItem, setCanDecrementOrderItem] = useState(true);
  const [canPrintOrder, setCanPrintOrder] = useState(true);
  const [canSettlePayment, setCanSettlePayment] = useState(true);
  const [canOpenCashDrawer, setCanOpenCashDrawer] = useState(false);
  const [canAutoOpenCashDrawer, setCanAutoOpenCashDrawer] = useState(true);
  const [canViewCashDrawerHistory, setCanViewCashDrawerHistory] = useState(false);
  const [activeModules, setActiveModules] = useState([]);
  const [activeModulesDetailed, setActiveModulesDetailed] = useState([]);
  const [termsAcceptedVersion, setTermsAcceptedVersion] = useState(null);
  const [termsAcceptedAt, setTermsAcceptedAt] = useState(null);
  const [isDemo, setIsDemo] = useState(false);
  const router = useRouter();

  const fetchAssignedMenus = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      console.log('[AuthContext] Device offline, skipping fetchAssignedMenus');
      setMenusLoading(false);
      return;
    }
    try {
      setMenusLoading(true);
      console.log('[AuthContext] Fetching assigned menus from /api/v1/users/menus...');
      const resp = await api.get('/api/v1/users/menus');
      console.log('[AuthContext] Menus response:', resp.data?.success, 'Count:', resp.data?.data?.length);
      if (resp.data.success) {
        setAssignedMenus(resp.data.data || []);
      }
    } catch (err) {
      if (err?.message !== 'Network Error') {
        console.error("[AuthContext] Failed to fetch assigned menus:", err?.response?.status || err?.message || err);
      }
    } finally {
      setMenusLoading(false);
    }
  };

  useEffect(() => {
    try {
      console.log('[AuthContext] Starting session initialization from storage/cookies...');
      // Check for session metadata in cookies or localStorage fallback
      const storedRole = getStorageItem('userRole');
      const storedEmail = getStorageItem('userEmail');
      const storedFirstName = getStorageItem('firstName');
      const storedLastName = getStorageItem('lastName');
      const storedStatus = (getStorageItem('subscriptionStatus') || '').toUpperCase();
      const storedExpiry = getStorageItem('subscriptionExpiryDate');
      const storedOrgId = getStorageItem('orgId');
      const storedOrgName = getStorageItem('orgName');
      const storedClientId = getStorageItem('clientId');
      const storedClientName = getStorageItem('clientName');
      const storedTerminalId = getStorageItem('terminalId');
      const storedTerminalName = getStorageItem('terminalName');
      const storedUserId = getStorageItem('userId');
      const storedCountry = getStorageItem('country');
      const storedTimezone = getStorageItem('timezone');
      const storedPosType = getStorageItem('posType');
      const storedCanCancelOrder = getStorageItem('canCancelOrder');
      const storedCanDeleteOrderItem = getStorageItem('canDeleteOrderItem');
      const storedCanDecrementOrderItem = getStorageItem('canDecrementOrderItem');
      const storedCanPrintOrder = getStorageItem('canPrintOrder');
      const storedCanSettlePayment = getStorageItem('canSettlePayment');
      const storedCanOpenCashDrawer = getStorageItem('canOpenCashDrawer');
      const storedCanAutoOpenCashDrawer = getStorageItem('canAutoOpenCashDrawer');
      const storedCanViewCashDrawerHistory = getStorageItem('canViewCashDrawerHistory');
      const storedModules = getStorageItem('activeModules');
      const storedModulesDetailed = getStorageItem('activeModulesDetailed');
      const storedTermsVersion = getStorageItem('termsAcceptedVersion');
      const storedTermsAt = getStorageItem('termsAcceptedAt');
      const storedIsDemo = getStorageItem('isDemo');
      
      console.log('[AuthContext] Storage loaded:', { storedEmail, storedRole, storedOrgId, storedClientId, storedStatus, storedTermsVersion, storedIsDemo });

      if (storedEmail) setEmail(storedEmail);
      if (storedFirstName) setFirstName(storedFirstName);
      if (storedLastName) setLastName(storedLastName);
      if (storedRole) setUserRole(storedRole);
      if (storedTermsVersion) setTermsAcceptedVersion(storedTermsVersion);
      if (storedTermsAt) setTermsAcceptedAt(storedTermsAt);
      if (storedIsDemo === 'true') setIsDemo(true);
      if (storedStatus) setSubscriptionStatus(storedStatus);
      if (storedOrgId) setOrgId(storedOrgId);
      if (storedOrgName) setOrgName(storedOrgName);
      if (storedClientId) setClientId(storedClientId);
      if (storedClientName) setClientName(storedClientName);
      if (storedTerminalId) setTerminalId(storedTerminalId);
      if (storedTerminalName) setTerminalName(storedTerminalName);
      if (storedUserId) setUserId(storedUserId);
      if (storedCountry) setCountry(storedCountry);
      if (storedTimezone) setTimezone(storedTimezone);
      if (storedPosType) setPosType(storedPosType);
      if (storedCanCancelOrder !== undefined) setCanCancelOrder(storedCanCancelOrder === 'true');
      if (storedCanDeleteOrderItem !== undefined) setCanDeleteOrderItem(storedCanDeleteOrderItem === 'true');
      if (storedCanDecrementOrderItem !== undefined) setCanDecrementOrderItem(storedCanDecrementOrderItem === 'true');
      if (storedCanPrintOrder !== undefined) setCanPrintOrder(storedCanPrintOrder === 'true');
      if (storedCanSettlePayment !== undefined) setCanSettlePayment(storedCanSettlePayment === 'true');
      if (storedCanOpenCashDrawer !== undefined && storedCanOpenCashDrawer !== null) setCanOpenCashDrawer(storedCanOpenCashDrawer === 'true');
      if (storedCanAutoOpenCashDrawer !== undefined && storedCanAutoOpenCashDrawer !== null) setCanAutoOpenCashDrawer(storedCanAutoOpenCashDrawer === 'true');
      if (storedCanViewCashDrawerHistory !== undefined && storedCanViewCashDrawerHistory !== null) setCanViewCashDrawerHistory(storedCanViewCashDrawerHistory === 'true');
      if (storedModules) {
        try {
          setActiveModules(JSON.parse(storedModules));
        } catch (e) {
          setActiveModules([]);
        }
      }
      if (storedModulesDetailed) {
        try {
          setActiveModulesDetailed(JSON.parse(storedModulesDetailed));
        } catch (e) {
          setActiveModulesDetailed([]);
        }
      }
      
      if (storedExpiry) {
        try {
          const parsed = JSON.parse(storedExpiry);
          setSubscriptionExpiryDate(parsed);
        } catch (e) {
          setSubscriptionExpiryDate(storedExpiry);
        }
      }

      // Auto-fetch and sync latest client profile (timezone, country) in the background if authenticated
      if (storedEmail) {
        const cookieOptions = getFrontendCookieOptions();
        Promise.all([
          api.get('/api/v1/clients/me', { skipAuthRedirect: true }).catch(() => null),
          storedOrgId ? api.get(`/api/v1/organizations/${storedOrgId}`, { skipAuthRedirect: true }).catch(() => null) : Promise.resolve(null)
        ]).then(([clientRes, orgRes]) => {
          const clientData = clientRes?.data?.success ? (clientRes.data.data || {}) : {};
          const orgData = orgRes?.data?.success ? (orgRes.data.data || {}) : {};
          
          const resolvedTimezone = orgData.timezone || clientData.timezone;
          const resolvedPosType = orgData.posType || clientData.posType;

          if (resolvedTimezone) {
            setTimezone(resolvedTimezone);
            setStorageItem('timezone', resolvedTimezone, cookieOptions);
          }
          if (clientData.country) {
            setCountry(clientData.country);
            setStorageItem('country', clientData.country, cookieOptions);
          }
          if (resolvedPosType) {
            setPosType(resolvedPosType);
            setStorageItem('posType', resolvedPosType, cookieOptions);
          }
        }).catch(err => console.error("[AuthContext] Profile sync error:", err));

        api.get('/api/v1/subscription/status', { skipAuthRedirect: true }).then(res => {
          if (res.data?.success) {
            const subData = res.data.data || {};
            updateSubscription(subData.status, subData.expiryDate, subData.activeModules, subData.activeModulesDetailed);
          }
        }).catch(err => console.error("[AuthContext] Subscription sync error:", err));

        // Fetch latest role permissions and user profile
        api.get('/api/v1/users/me', { skipAuthRedirect: true }).then(res => {
          if (res.data?.success && res.data?.data) {
            const u = res.data.data;
            if (u.canCancelOrder !== undefined) {
              setCanCancelOrder(u.canCancelOrder);
              setStorageItem('canCancelOrder', String(u.canCancelOrder), cookieOptions);
            }
            if (u.canDeleteOrderItem !== undefined) {
              setCanDeleteOrderItem(u.canDeleteOrderItem);
              setStorageItem('canDeleteOrderItem', String(u.canDeleteOrderItem), cookieOptions);
            }
            if (u.canDecrementOrderItem !== undefined) {
              setCanDecrementOrderItem(u.canDecrementOrderItem);
              setStorageItem('canDecrementOrderItem', String(u.canDecrementOrderItem), cookieOptions);
            }
            if (u.canPrintOrder !== undefined) {
              setCanPrintOrder(u.canPrintOrder);
              setStorageItem('canPrintOrder', String(u.canPrintOrder), cookieOptions);
            }
            if (u.canSettlePayment !== undefined && u.canSettlePayment !== null) {
              setCanSettlePayment(u.canSettlePayment);
              setStorageItem('canSettlePayment', String(u.canSettlePayment), cookieOptions);
            }
            if (u.canOpenCashDrawer !== undefined && u.canOpenCashDrawer !== null) {
              setCanOpenCashDrawer(u.canOpenCashDrawer);
              setStorageItem('canOpenCashDrawer', String(u.canOpenCashDrawer), cookieOptions);
            }
            if (u.canAutoOpenCashDrawer !== undefined && u.canAutoOpenCashDrawer !== null) {
              setCanAutoOpenCashDrawer(u.canAutoOpenCashDrawer);
              setStorageItem('canAutoOpenCashDrawer', String(u.canAutoOpenCashDrawer), cookieOptions);
            }
            if (u.canViewCashDrawerHistory !== undefined && u.canViewCashDrawerHistory !== null) {
              setCanViewCashDrawerHistory(u.canViewCashDrawerHistory);
              setStorageItem('canViewCashDrawerHistory', String(u.canViewCashDrawerHistory), cookieOptions);
            }
            if (u.role) {
              setUserRole(u.role);
              setStorageItem('userRole', u.role, cookieOptions);
            }
          }
        }).catch(() => {});

        // Fetch assigned menus for the logged-in user
        fetchAssignedMenus();
      } else {
        setMenusLoading(false);
      }
    } catch (err) {
      console.error("[AuthContext] Init error:", err);
    } finally {
      console.log('[AuthContext] Session init complete, setting loading = false');
      setLoading(false);
    }
  }, []);

  const syncRolePermissions = useCallback((perms) => {
    if (!perms) return;
    const cookieOptions = getFrontendCookieOptions();
    if (perms.canCancelOrder !== undefined) {
      setCanCancelOrder(perms.canCancelOrder);
      setStorageItem('canCancelOrder', String(perms.canCancelOrder), cookieOptions);
    }
    if (perms.canDeleteOrderItem !== undefined) {
      setCanDeleteOrderItem(perms.canDeleteOrderItem);
      setStorageItem('canDeleteOrderItem', String(perms.canDeleteOrderItem), cookieOptions);
    }
    if (perms.canDecrementOrderItem !== undefined) {
      setCanDecrementOrderItem(perms.canDecrementOrderItem);
      setStorageItem('canDecrementOrderItem', String(perms.canDecrementOrderItem), cookieOptions);
    }
    if (perms.canPrintOrder !== undefined) {
      setCanPrintOrder(perms.canPrintOrder);
      setStorageItem('canPrintOrder', String(perms.canPrintOrder), cookieOptions);
    }
    if (perms.canSettlePayment !== undefined && perms.canSettlePayment !== null) {
      setCanSettlePayment(perms.canSettlePayment);
      setStorageItem('canSettlePayment', String(perms.canSettlePayment), cookieOptions);
    }
    if (perms.canOpenCashDrawer !== undefined && perms.canOpenCashDrawer !== null) {
      setCanOpenCashDrawer(perms.canOpenCashDrawer);
      setStorageItem('canOpenCashDrawer', String(perms.canOpenCashDrawer), cookieOptions);
    }
    if (perms.canAutoOpenCashDrawer !== undefined && perms.canAutoOpenCashDrawer !== null) {
      setCanAutoOpenCashDrawer(perms.canAutoOpenCashDrawer);
      setStorageItem('canAutoOpenCashDrawer', String(perms.canAutoOpenCashDrawer), cookieOptions);
    }
    if (perms.canViewCashDrawerHistory !== undefined && perms.canViewCashDrawerHistory !== null) {
      setCanViewCashDrawerHistory(perms.canViewCashDrawerHistory);
      setStorageItem('canViewCashDrawerHistory', String(perms.canViewCashDrawerHistory), cookieOptions);
    }
  }, []);

  const login = (data) => {
    const role = data.role;
    const userEmail = data.email;
    const status = (data.subscriptionStatus || data.subscription_status || '').toUpperCase();
    let expiry = data.subscriptionExpiryDate || data.subscription_expiry_date;
    const tz = data.timezone || 'UTC+5:30 (India)';
    
    if (Array.isArray(expiry)) {
      expiry = new Date(expiry[0], expiry[1]-1, expiry[2], expiry[3]||0, expiry[4]||0).toISOString();
    }
    
    setUserRole(role);
    setEmail(userEmail);
    setFirstName(data.firstName || null);
    setLastName(data.lastName || null);
    setSubscriptionStatus(status);
    setSubscriptionExpiryDate(expiry);
    setOrgId(data.orgId || null);
    setOrgName(data.orgName || null);
    setClientId(data.clientId || null);
    setClientName(data.clientName || null);
    setTerminalId(data.terminalId || null);
    setTerminalName(data.terminalName || null);
    setUserId(data.userId || null);
    setCountry(data.country || null);
    setTimezone(tz);
    
    // Explicit boolean casting for permissions
    const pCanCancelOrder = data.canCancelOrder !== undefined ? data.canCancelOrder : true;
    const pCanDeleteOrderItem = data.canDeleteOrderItem !== undefined ? data.canDeleteOrderItem : true;
    const pCanDecrementOrderItem = data.canDecrementOrderItem !== undefined ? data.canDecrementOrderItem : true;
    const pCanPrintOrder = data.canPrintOrder !== undefined ? data.canPrintOrder : true;
    const pCanSettlePayment = data.canSettlePayment !== undefined && data.canSettlePayment !== null ? Boolean(data.canSettlePayment) : true;
    const pCanOpenCashDrawer = data.canOpenCashDrawer !== undefined && data.canOpenCashDrawer !== null ? Boolean(data.canOpenCashDrawer) : false;
    const pCanAutoOpenCashDrawer = data.canAutoOpenCashDrawer !== undefined && data.canAutoOpenCashDrawer !== null ? Boolean(data.canAutoOpenCashDrawer) : true;
    const pCanViewCashDrawerHistory = data.canViewCashDrawerHistory !== undefined && data.canViewCashDrawerHistory !== null ? Boolean(data.canViewCashDrawerHistory) : false;

    setCanCancelOrder(pCanCancelOrder);
    setCanDeleteOrderItem(pCanDeleteOrderItem);
    setCanDecrementOrderItem(pCanDecrementOrderItem);
    setCanPrintOrder(pCanPrintOrder);
    setCanSettlePayment(pCanSettlePayment);
    setCanOpenCashDrawer(pCanOpenCashDrawer);
    setCanAutoOpenCashDrawer(pCanAutoOpenCashDrawer);
    setCanViewCashDrawerHistory(pCanViewCashDrawerHistory);
    
    const cookieOptions = getFrontendCookieOptions();
    const demoFlag = Boolean(data.isDemo);
    setIsDemo(demoFlag);
    setStorageItem('isDemo', demoFlag ? 'true' : 'false', cookieOptions);
    
    // Store access token and refresh token with storage fallback
    if (data.accessToken) setStorageItem('access_token', data.accessToken, cookieOptions);
    if (demoFlag) {
      removeStorageItem('refresh_token', { path: '/' });
    } else if (data.refreshToken) {
      setStorageItem('refresh_token', data.refreshToken, cookieOptions);
    }
    
    if (role) setStorageItem('userRole', role, cookieOptions);
    if (userEmail) setStorageItem('userEmail', userEmail, cookieOptions);
    if (data.firstName) setStorageItem('firstName', data.firstName, cookieOptions);
    if (data.lastName) setStorageItem('lastName', data.lastName, cookieOptions);
    if (status) setStorageItem('subscriptionStatus', status, cookieOptions);
    if (expiry) {
      const expiryStr = typeof expiry === 'string' ? expiry : JSON.stringify(expiry);
      setStorageItem('subscriptionExpiryDate', expiryStr, cookieOptions);
    }
    if (data.orgId) setStorageItem('orgId', data.orgId, cookieOptions);
    if (data.orgName) setStorageItem('orgName', data.orgName, cookieOptions);
    if (data.clientId) setStorageItem('clientId', data.clientId, cookieOptions);
    if (data.clientName) setStorageItem('clientName', data.clientName, cookieOptions);
    if (data.terminalId) setStorageItem('terminalId', data.terminalId, cookieOptions);
    if (data.terminalName) setStorageItem('terminalName', data.terminalName, cookieOptions);
    if (data.userId) setStorageItem('userId', data.userId, cookieOptions);
    if (data.country) setStorageItem('country', data.country, cookieOptions);
    setStorageItem('timezone', tz, cookieOptions);
    
    if (data.termsAcceptedVersion) {
      setTermsAcceptedVersion(data.termsAcceptedVersion);
      setStorageItem('termsAcceptedVersion', data.termsAcceptedVersion, cookieOptions);
    }
    if (data.termsAcceptedAt) {
      const termsAtStr = typeof data.termsAcceptedAt === 'string' ? data.termsAcceptedAt : JSON.stringify(data.termsAcceptedAt);
      setTermsAcceptedAt(termsAtStr);
      setStorageItem('termsAcceptedAt', termsAtStr, cookieOptions);
    }

    setStorageItem('canCancelOrder', String(pCanCancelOrder), cookieOptions);
    setStorageItem('canDeleteOrderItem', String(pCanDeleteOrderItem), cookieOptions);
    setStorageItem('canDecrementOrderItem', String(pCanDecrementOrderItem), cookieOptions);
    setStorageItem('canPrintOrder', String(pCanPrintOrder), cookieOptions);
    setStorageItem('canSettlePayment', String(pCanSettlePayment), cookieOptions);
    setStorageItem('canOpenCashDrawer', String(pCanOpenCashDrawer), cookieOptions);
    setStorageItem('canAutoOpenCashDrawer', String(pCanAutoOpenCashDrawer), cookieOptions);
    setStorageItem('canViewCashDrawerHistory', String(pCanViewCashDrawerHistory), cookieOptions);

    // Fetch assigned menus immediately after login
    fetchAssignedMenus();

    // Async fetch to overwrite timezone with Branch timezone if applicable
    Promise.all([
      api.get('/api/v1/clients/me', { skipAuthRedirect: true }).catch(() => null),
      data.orgId ? api.get(`/api/v1/organizations/${data.orgId}`, { skipAuthRedirect: true }).catch(() => null) : Promise.resolve(null)
    ]).then(([clientRes, orgRes]) => {
      const clientData = clientRes?.data?.success ? (clientRes.data.data || {}) : {};
      const orgData = orgRes?.data?.success ? (orgRes.data.data || {}) : {};
      const resolvedTimezone = orgData.timezone || clientData.timezone;
      const resolvedPosType = orgData.posType || clientData.posType;
      if (resolvedTimezone) {
        setTimezone(resolvedTimezone);
        setStorageItem('timezone', resolvedTimezone, cookieOptions);
      }
      if (resolvedPosType) {
        setPosType(resolvedPosType);
        setStorageItem('posType', resolvedPosType, cookieOptions);
      }
    }).catch(() => {});
  };

  const updateSubscription = useCallback((status, expiry, activeModulesList, activeModulesDetailedList) => {
    const normalizedStatus = (status || '').toUpperCase();
    const cookieOptions = getFrontendCookieOptions();

    setSubscriptionStatus(normalizedStatus || null);
    setSubscriptionExpiryDate(expiry || null);
    
    const modules = activeModulesList || [];
    setActiveModules(modules);

    const detailedModules = activeModulesDetailedList || [];
    setActiveModulesDetailed(detailedModules);

    if (normalizedStatus) {
      setStorageItem('subscriptionStatus', normalizedStatus, cookieOptions);
    } else {
      removeStorageItem('subscriptionStatus', { path: '/' });
    }

    if (expiry) {
      const expiryStr = typeof expiry === 'string' ? expiry : JSON.stringify(expiry);
      setStorageItem('subscriptionExpiryDate', expiryStr, cookieOptions);
    } else {
      removeStorageItem('subscriptionExpiryDate', { path: '/' });
    }
    
    if (modules.length > 0) {
      setStorageItem('activeModules', JSON.stringify(modules), cookieOptions);
    } else {
      removeStorageItem('activeModules', { path: '/' });
    }

    if (detailedModules.length > 0) {
      setStorageItem('activeModulesDetailed', JSON.stringify(detailedModules), cookieOptions);
    } else {
      removeStorageItem('activeModulesDetailed', { path: '/' });
    }
  }, []);

  const logout = async () => {
    setUserRole(null);
    setEmail(null);
    setFirstName(null);
    setLastName(null);
    setSubscriptionStatus(null);
    setSubscriptionExpiryDate(null);
    setOrgId(null);
    setOrgName(null);
    setClientId(null);
    setClientName(null);
    setTerminalId(null);
    setTerminalName(null);
    setUserId(null);
    setCountry(null);
    setTimezone(null);
    setPosType(null);
    setAssignedMenus([]);
    
    const removeOptions = { path: '/' };
    removeStorageItem('access_token', removeOptions);
    removeStorageItem('refresh_token', removeOptions);
    removeStorageItem('userRole', removeOptions);
    removeStorageItem('userEmail', removeOptions);
    removeStorageItem('firstName', removeOptions);
    removeStorageItem('lastName', removeOptions);
    removeStorageItem('subscriptionStatus', removeOptions);
    removeStorageItem('subscriptionExpiryDate', removeOptions);
    removeStorageItem('orgId', removeOptions);
    removeStorageItem('orgName', removeOptions);
    removeStorageItem('clientId', removeOptions);
    removeStorageItem('clientName', removeOptions);
    removeStorageItem('terminalId', removeOptions);
    removeStorageItem('terminalName', removeOptions);
    removeStorageItem('userId', removeOptions);
    removeStorageItem('currency', removeOptions);
    removeStorageItem('country', removeOptions);
    removeStorageItem('timezone', removeOptions);
    removeStorageItem('posType', removeOptions);
    removeStorageItem('canCancelOrder', removeOptions);
    removeStorageItem('canDeleteOrderItem', removeOptions);
    removeStorageItem('canDecrementOrderItem', removeOptions);
    removeStorageItem('canPrintOrder', removeOptions);
    removeStorageItem('canSettlePayment', removeOptions);
    removeStorageItem('canOpenCashDrawer', removeOptions);
    removeStorageItem('canAutoOpenCashDrawer', removeOptions);
    removeStorageItem('canViewCashDrawerHistory', removeOptions);
    removeStorageItem('activeModulesDetailed', removeOptions);
    removeStorageItem('termsAcceptedVersion', removeOptions);
    removeStorageItem('termsAcceptedAt', removeOptions);
    removeStorageItem('isDemo', removeOptions);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem('PRINT_UPI_ID');
        window.localStorage.removeItem('PRINT_UPI_PAYEE_NAME');
      } catch (e) {}
      invalidatePrintTemplateCache();
      window.dispatchEvent(new Event('cafeqr-config-updated'));
    }
    
    setTermsAcceptedVersion(null);
    setTermsAcceptedAt(null);
    setIsDemo(false);
    
    try {
      await api.post('/api/v1/auth/logout');
    } catch (err) {
      console.error("Logout backend notification failed:", err);
    } finally {
      router.push('/login');
    }
  };

  const getNormalizedDate = (val) => {
    if (!val) return null;
    try {
      if (Array.isArray(val)) {
        return new Date(val[0], val[1]-1, val[2], val[3]||0, val[4]||0);
      }
      let dateStr = String(val);
      if (dateStr.includes(' ') && !dateStr.includes('T')) {
        dateStr = dateStr.replace(' ', 'T');
      }
      const dotIndex = dateStr.indexOf('.');
      if (dotIndex !== -1) {
        const fraction = dateStr.substring(dotIndex + 1);
        if (fraction.length > 3) {
          dateStr = dateStr.substring(0, dotIndex + 4); 
        }
      }
      const d = new Date(dateStr);
      return isNaN(d.getTime()) ? null : d;
    } catch (e) {
      return null;
    }
  };

  const normalizedExpiryDate = getNormalizedDate(subscriptionExpiryDate);
  const isAuthenticated = !!email;

  const isActive = (() => {
    if (!isAuthenticated) return false;
    const status = (subscriptionStatus || '').toUpperCase();
    const isTrialOrActive = status === 'TRIAL' || status === 'ACTIVE';
    const isExpired = normalizedExpiryDate && normalizedExpiryDate < new Date();
    return isTrialOrActive && !isExpired;
  })();

  const switchBranch = (newOrgId, newOrgName, newTimezone, newPosType) => {
    resetPaymentTypesCache();
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem('PRINT_UPI_ID');
        window.localStorage.removeItem('PRINT_UPI_PAYEE_NAME');
      } catch (e) {}
      invalidatePrintTemplateCache();
    }
    setOrgId(newOrgId || null);
    setOrgName(newOrgName || null);
    setTimezone(newTimezone || null);
    if (newPosType) setPosType(newPosType);
    const cookieOptions = getFrontendCookieOptions();
    if (newOrgId) {
      setStorageItem('orgId', newOrgId, cookieOptions);
    } else {
      removeStorageItem('orgId', { path: '/' });
    }
    if (newOrgName) {
      setStorageItem('orgName', newOrgName, cookieOptions);
    } else {
      removeStorageItem('orgName', { path: '/' });
    }
    if (newTimezone) {
      setStorageItem('timezone', newTimezone, cookieOptions);
    } else {
      removeStorageItem('timezone', { path: '/' });
    }
    if (newPosType) {
      setStorageItem('posType', newPosType, cookieOptions);
    }
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  const hasModule = (moduleName, targetOrgId = null) => {
    if (subscriptionStatus === 'TRIAL' && isActive) {
      return true; // All-Access Free Trial
    }
    return activeModules.includes(moduleName);
  };

  const recordTermsAcceptance = async (version = 'v1.0') => {
    try {
      const cookieOptions = getFrontendCookieOptions();
      const resp = await api.post('/api/v1/auth/accept-terms', { termsVersion: version });
      if (resp.data?.success) {
        const acceptedVersion = resp.data.data?.termsAcceptedVersion || version;
        const acceptedAt = resp.data.data?.termsAcceptedAt || new Date().toISOString();
        setTermsAcceptedVersion(acceptedVersion);
        setTermsAcceptedAt(acceptedAt);
        setStorageItem('termsAcceptedVersion', acceptedVersion, cookieOptions);
        setStorageItem('termsAcceptedAt', String(acceptedAt), cookieOptions);
        return true;
      }
    } catch (err) {
      console.error('[AuthContext] recordTermsAcceptance failed:', err);
      throw err;
    }
    return false;
  };

  return (
    <AuthContext.Provider value={{ 
      userRole,
      email,
      subscriptionStatus, 
      subscriptionExpiryDate, 
      normalizedExpiryDate,
      login, 
      updateSubscription,
      logout, 
      isAuthenticated, 
      isActive,
      orgId,
      orgName,
      switchBranch,
      clientId,
      clientName,
      terminalId,
      terminalName,
      userId,
      firstName,
      lastName,
      fullName: firstName ? `${firstName} ${lastName || ''}`.trim() : null,
      country,
      timezone,
      posType,
      assignedMenus,
      menusLoading,
      fetchAssignedMenus,
      canCancelOrder,
      canDeleteOrderItem,
      canDecrementOrderItem,
      canPrintOrder,
      canSettlePayment,
      canOpenCashDrawer,
      canAutoOpenCashDrawer,
      canViewCashDrawerHistory,
      syncRolePermissions,
      activeModules,
      activeModulesDetailed,
      termsAcceptedVersion,
      termsAcceptedAt,
      isDemo,
      recordTermsAcceptance,
      hasModule,
      loading 
    }}>
      {loading ? (
        <div style={{ display: 'flex', minHeight: '100vh', height: '100%', alignItems: 'center', justifyContent: 'center', background: '#0f172a', color: '#f97316', fontFamily: 'sans-serif' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '32px', height: '32px', border: '3px solid #334155', borderTopColor: '#f97316', borderRadius: '50%' }} />
            <span style={{ fontSize: '13px', fontWeight: '600', color: '#94a3b8' }}>Loading CafeQR...</span>
          </div>
        </div>
      ) : children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);

