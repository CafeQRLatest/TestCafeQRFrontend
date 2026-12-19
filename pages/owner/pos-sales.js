import React, { useState, useEffect, useCallback, useRef } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import DashboardLayout from '../../components/DashboardLayout';
import PosSaleContainer from '../../components/PosSale';
import PosOrderTypeModal from '../../components/PosOrderTypeModal';
import { useAuth } from '../../context/AuthContext';
import api from '../../utils/api';
import { fetchSalesScreenDetails, fetchBootstrap, fetchSaleConfigurations } from '../../components/PosSale/services/posSaleApi';

import { isKitchenModuleEnabled, getCachedConfig, setCachedConfig } from '../../utils/moduleVisibility';
import NiceSelect from '../../components/NiceSelect';
import { FaExclamationCircle } from 'react-icons/fa';
import { normalizeOrder } from '../../utils/normalizeOrder';
import {
  isAndroidPrintStationEnabled,
  markCloudPrintJobPrinted,
  localPrintWillHandleKind,
  enqueueCloudPrintJob,
} from '../../utils/cloudPrintStation';
import { isNativePrintServicePaired } from '../../utils/printServiceClient';
import KotPrint from '../../components/KotPrint';
import DemoActivateModal from '../../components/DemoActivateModal';
import { trackMetaPixel } from '../../utils/metaPixel';

const KITCHEN_PRINT_STATUSES = new Set(['KITCHEN', 'CONFIRMED', 'IN_PROGRESS', 'READY']);
const FINAL_BILL_PRINT_STATUSES = new Set(['BILLED', 'COMPLETED']);

function resolveCreatedPrintKind(order, requestedKind) {
  if (requestedKind === 'settle') return 'settle';
  const status = String(order?.orderStatus || order?.order_status || '').toUpperCase();
  if (KITCHEN_PRINT_STATUSES.has(status)) return 'kot';
  if (FINAL_BILL_PRINT_STATUSES.has(status)) return 'bill';
  return requestedKind === 'kot' ? 'kot' : 'bill';
}

export default function PosSalesPage() {
  const router = useRouter();
  const { isAuthenticated, loading: authLoading, orgId, switchBranch, isDemo } = useAuth();

  const [activeView, setActiveView] = useState('order_type'); // 'order_type' | 'billing' | 'branch_select' | 'loading'
  const [config, setConfig] = useState(() => getCachedConfig());
  const [bootstrapData, setBootstrapData] = useState(null);
  const [tables, setTables] = useState([]);
  const [creditCustomers, setCreditCustomers] = useState([]);
  const [selectedTable, setSelectedTable] = useState(null);
  const [branches, setBranches] = useState([]);
  const [printOrder, setPrintOrder] = useState(null);
  const [printKind, setPrintKind] = useState('bill');
  const [showDemoActivateModal, setShowDemoActivateModal] = useState(false);

  const isMountedRef = useRef(true);
  const isPopStateRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Fetch available branches
  useEffect(() => {
    async function loadBranches() {
      try {
        const res = await api.get('/api/v1/organizations');
        const list = res.data?.data || [];
        if (Array.isArray(list) && isMountedRef.current) {
          setBranches(list);
          // If only 1 branch exists and orgId is not set, auto-switch to it
          if (!orgId && list.length === 1 && switchBranch) {
            switchBranch(list[0].id, list[0].name);
          }
        }
      } catch (_) {}
    }
    if (isAuthenticated) {
      loadBranches();
    }
  }, [isAuthenticated, orgId, switchBranch]);

  // Redirect if not authenticated
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push('/login');
    }
  }, [authLoading, isAuthenticated, router]);

  // Fetch active tables from backend
  const fetchActiveTables = useCallback(async () => {
    try {
      const res = await api.get('/api/v1/tables/active');
      const list = res.data?.data || [];
      if (Array.isArray(list) && isMountedRef.current) {
        setTables(list);
      }
      return list;
    } catch (err) {
      console.warn('Failed to fetch active tables:', err?.message || err);
      return [];
    }
  }, []);

  // Bootstrap configuration and initial routing
  useEffect(() => {
    if (authLoading) return;

    if (!isAuthenticated) {
      router.push('/login');
      return;
    }

    if (!orgId) {
      if (isMountedRef.current) {
        setActiveView('branch_select');
      }
      return;
    }

    // Instantly ensure activeView is 'order_type' if user had no table selected
    if (isMountedRef.current && (activeView === 'loading' || activeView === 'branch_select')) {
      setActiveView('order_type');
    }

    let isEffectActive = true;

    async function bootstrapPos() {
      try {
        // 1. Kick off full sales screen details in parallel (non-blocking)
        const detailsPromise = fetchSalesScreenDetails().catch(bootstrapErr => {
          console.warn('Sales screen details background fetch:', bootstrapErr?.message || bootstrapErr);
          return null;
        });

        // 2. Fast-load configurations & active tables concurrently for immediate display
        const [configRes, tablesRes] = await Promise.allSettled([
          fetchSaleConfigurations().catch(() => null),
          fetchActiveTables().catch(() => [])
        ]);

        let cfg = null;
        if (configRes.status === 'fulfilled' && configRes.value) {
          cfg = configRes.value;
          if (isEffectActive && isMountedRef.current) {
            setConfig(cfg);
            setCachedConfig(cfg);
          }
        }

        // Hydrate full bootstrap data in state when ready
        detailsPromise.then((details) => {
          if (isEffectActive && isMountedRef.current && details) {
            setBootstrapData(details);
            if (!cfg && details.configuration) {
              cfg = details.configuration;
              setConfig(cfg);
            }
            if (Array.isArray(details.tables) && details.tables.length > 0) {
              setTables(details.tables);
            }
          }
        });

        // Fallback or hydrate if sendToKitchenEnabled is not present
        if (!cfg || typeof cfg.sendToKitchenEnabled === 'undefined') {
          try {
            const res = await api.get('/api/v1/configurations');
            const data = res.data?.data;
            if (data && isEffectActive && isMountedRef.current) {
              cfg = { ...(data || {}), ...(cfg || {}) };
              if (typeof data.sendToKitchenEnabled !== 'undefined') {
                cfg.sendToKitchenEnabled = data.sendToKitchenEnabled;
              }
              setConfig(cfg);
            }
          } catch (_) {}
        }

        if (isEffectActive && isMountedRef.current) {
          if (cfg) setConfig(cfg);
          setSelectedTable(null);
          setActiveView(prev => (prev === 'loading' || prev === 'branch_select' ? 'order_type' : prev));
        }
      } catch (err) {
        console.error('Failed to initialize POS V2 bootstrap:', err);
        if (isEffectActive && isMountedRef.current) {
          setSelectedTable(null);
          setActiveView(prev => (prev === 'loading' || prev === 'branch_select' ? 'order_type' : prev));
        }
      }
    }

    bootstrapPos();

    return () => {
      isEffectActive = false;
    };
  }, [isAuthenticated, authLoading, orgId, fetchActiveTables, router]);

  const isSendToKitchenOn = isKitchenModuleEnabled(config);
  const isTableManagementOn = Boolean(config?.tableManagementEnabled ?? config?.tableEnabled);
  // The order-type panel is only useful when at least one of table management,
  // send-to-kitchen or delivery is on. With all three off there is nothing to
  // choose or track, so go straight to the POS billing screen.
  const isDeliveryOn = Boolean(config?.onlineDeliveryEnabled ?? config?.pm_online_delivery ?? false);
  const isTableFeatureOn = Boolean(config?.tableManagementEnabled ?? config?.tableEnabled ?? true);
  const needsOrderTypeModal = !config || isTableFeatureOn || isSendToKitchenOn || isDeliveryOn;

  // Fetch active credit customers if credit is enabled
  useEffect(() => {
    if (config?.creditEnabled) {
      api.get('/api/v1/credit/customers', { params: { status: 'ACTIVE' } })
        .then(res => {
          const list = res.data?.data || [];
          if (Array.isArray(list) && isMountedRef.current) {
            setCreditCustomers(list);
          }
        })
        .catch(() => {});
    }
  }, [config?.creditEnabled]);

  // Ensure that if no table is selected, we always stay on Board view
  useEffect(() => {
    if (activeView === 'billing' && !selectedTable && needsOrderTypeModal) {
      setActiveView('order_type');
    }
  }, [activeView, selectedTable, needsOrderTypeModal]);

  // No order-type panel needed: open the counter billing screen directly.
  useEffect(() => {
    if (needsOrderTypeModal || selectedTable) return;
    if (activeView !== 'order_type' && activeView !== 'billing') return;
    setSelectedTable({ tableNumber: 'COUNTER', id: null, orderType: 'TAKEAWAY' });
    setActiveView('billing');
  }, [needsOrderTypeModal, selectedTable, activeView]);

  // Browser back-button handling
  useEffect(() => {
    if (typeof window === 'undefined' || !needsOrderTypeModal) return;

    const handlePopState = () => {
      isPopStateRef.current = true;
      if (activeView === 'billing') {
        if (isTableManagementOn) {
          fetchActiveTables();
        }
        setSelectedTable(null);
        setActiveView('order_type');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [activeView, needsOrderTypeModal, isTableManagementOn, fetchActiveTables]);

  const handleOrderTypeSelected = useCallback(({ orderType, table, additionalTables }) => {
    if (orderType === 'TABLE' && table) {
      const status = String(table.status || 'AVAILABLE').toUpperCase();
      if (status !== 'AVAILABLE') {
        return;
      }
      setSelectedTable({
        ...table,
        orderType: 'TABLE',
        ...(additionalTables?.length ? { additionalTables } : {}),
      });
    } else if (orderType === 'DELIVERY') {
      setSelectedTable({
        tableNumber: 'COUNTER',
        id: null,
        orderType: 'DELIVERY',
      });
    } else {
      // TAKEAWAY or DINE_IN (counter)
      setSelectedTable({
        tableNumber: 'COUNTER',
        id: null,
        orderType: orderType || 'TAKEAWAY',
      });
    }

    // Push browser history state for seamless back button
    if (typeof window !== 'undefined' && needsOrderTypeModal) {
      window.history.pushState({ cafeqrPosView: 'billing' }, '');
    }

    setActiveView('billing');
  }, [needsOrderTypeModal]);

  const handleBackFromBilling = useCallback(() => {
    if (needsOrderTypeModal) {
      // Return to order-type / table selector and refresh tables
      if (isTableManagementOn) {
        fetchActiveTables();
      }
      setSelectedTable(null);
      setActiveView('order_type');
    } else {
      router.push('/owner/dashboard');
    }
  }, [needsOrderTypeModal, isTableManagementOn, fetchActiveTables, router]);

  const handleOrderCreated = useCallback(async (rawOrder, kind) => {
    const order = normalizeOrder(rawOrder);
    const resolvedPrintKind = resolveCreatedPrintKind(order, kind);

    // Auto-print locally in 0ms if local print is configured
    if (localPrintWillHandleKind(resolvedPrintKind)) {
      setPrintOrder(order);
      setPrintKind(resolvedPrintKind);
      if (order?.id) {
        markCloudPrintJobPrinted(order, resolvedPrintKind).catch((error) => {
          console.warn('Unable to pre-emptively mark cloud print job printed:', error?.message || error);
        });
      }
    }

    if (isDemo && typeof window !== 'undefined' && !window.sessionStorage.getItem('cafeqr_demo_order_cta_shown')) {
      window.sessionStorage.setItem('cafeqr_demo_order_cta_shown', '1');
      trackMetaPixel('DemoOrderCompleted', { order_type: order?.orderType || kind || 'POS' }, true);
      setShowDemoActivateModal(true);
    }

    // Navigate back to board/order-type
    if (needsOrderTypeModal) {
      if (isTableManagementOn) {
        fetchActiveTables();
      }
      setSelectedTable(null);
      setActiveView('order_type');
    } else {
      setSelectedTable({
        tableNumber: 'COUNTER',
        id: null,
        orderType: 'TAKEAWAY'
      });
    }
  }, [isDemo, needsOrderTypeModal, isTableManagementOn, fetchActiveTables]);

  const handleLocalPrintDone = useCallback(() => {
    const printedOrder = printOrder;
    const printedKind = printKind;
    setPrintOrder(null);

    const isTakeawayOrder = printedOrder && (
      String(printedOrder.fulfillmentType || printedOrder.fulfillment_type || '').toUpperCase() === 'TAKEAWAY' ||
      String(printedOrder.orderType || printedOrder.order_type || '').toUpperCase() === 'TAKEAWAY' ||
      printedOrder.tableNumber === 'COUNTER'
    );

    const isDineInOrder = printedOrder && !isTakeawayOrder && (
      String(printedOrder.fulfillmentType || printedOrder.fulfillment_type || '').toUpperCase() === 'DINE_IN' ||
      (printedOrder.tableNumber && printedOrder.tableNumber !== 'COUNTER')
    );

    const shouldChainedPrintKot = (
      (config?.takeawayAutoPrintKotOnSettle && isTakeawayOrder) ||
      (config?.dineInAutoPrintKotOnSettle && isDineInOrder)
    ) && printedKind === 'bill' && !printedOrder?._chainedKotDone;

    if (printedOrder && !printedOrder.offline) {
      markCloudPrintJobPrinted(printedOrder, printedKind)
        .catch((error) => {
          console.warn('Unable to mark cloud print job printed:', error?.message || error);
        })
        .finally(() => {
          if (shouldChainedPrintKot) {
            setTimeout(() => {
              setPrintOrder({ ...printedOrder, _chainedKotDone: true });
              setPrintKind('kot');
            }, 300);
          }
        });
    } else {
      if (shouldChainedPrintKot) {
        setTimeout(() => {
          setPrintOrder({ ...printedOrder, _chainedKotDone: true });
          setPrintKind('kot');
        }, 300);
      }
    }
  }, [config?.takeawayAutoPrintKotOnSettle, config?.dineInAutoPrintKotOnSettle, printKind, printOrder]);

  const handlePrintOrder = useCallback(async (order, kind) => {
    try {
      if (!localPrintWillHandleKind(kind)) {
        try {
          await enqueueCloudPrintJob(order, kind);
        } catch (_) {}
        return;
      }

      const hasLines = (Array.isArray(order?.lines) && order.lines.length > 0) ||
                       (Array.isArray(order?.order_lines) && order.order_lines.length > 0) ||
                       (Array.isArray(order?.items) && order.items.length > 0);
      let fullOrder = order;
      if (!hasLines && order?.id) {
        try {
          const { data } = await api.get(`/api/v1/orders/${order.id}`);
          fullOrder = data?.data || order;
        } catch (_) {}
      }
      setPrintOrder({ ...fullOrder, _manualPrint: true });
      setPrintKind(kind);
      if (order?.id) {
        markCloudPrintJobPrinted(order, kind).catch((error) => {
          console.warn('Unable to mark cloud print job printed:', error?.message || error);
        });
      }
    } catch (e) {
      console.error('Print preparation failed', e);
    }
  }, []);

  // Branch Selection Screen
  if (activeView === 'branch_select' || (!authLoading && !orgId)) {
    return (
      <DashboardLayout title="POS (V2)">
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: 'calc(100dvh - 120px)',
          background: '#f8fafc',
          padding: '24px',
          textAlign: 'center',
          gap: '16px'
        }}>
          <FaExclamationCircle style={{ fontSize: '40px', color: '#f59e0b' }} />
          <h2 style={{ fontSize: '1.25rem', fontWeight: 600, color: '#1e293b', margin: 0 }}>Select a Branch</h2>
          <p style={{ color: '#64748b', maxWidth: '420px', margin: 0 }}>
            POS (V2) requires an active branch. Choose a branch below to begin taking orders.
          </p>
          {branches.length > 0 && (
            <div style={{ width: 'min(100%, 340px)', marginTop: '8px' }}>
              <NiceSelect
                options={branches.map(b => ({ value: b.id, label: b.name }))}
                value=""
                onChange={(selectedId) => {
                  const b = branches.find(x => x.id === selectedId);
                  if (switchBranch && selectedId) {
                    switchBranch(selectedId, b?.name);
                  }
                }}
              />
            </div>
          )}
        </div>
      </DashboardLayout>
    );
  }

  // Loading Screen (Only during authentication resolution)
  if (authLoading) {
    return (
      <DashboardLayout title="POS (V2)" hideTitle noPadding>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: 'calc(100dvh - 60px)',
          background: '#f8fafc',
          color: '#64748b',
          fontSize: '1rem',
          gap: '12px'
        }}>
          <div style={{
            width: '24px',
            height: '24px',
            border: '3px solid #e2e8f0',
            borderTopColor: '#0ea5e9',
            borderRadius: '50%',
            animation: 'spin 0.8s linear infinite'
          }} />
          <span>Loading POS Configurations & Data...</span>
          <style jsx>{`
            @keyframes spin {
              to { transform: rotate(360deg); }
            }
          `}</style>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout title="POS (V2)" hideTitle noPadding>
      <Head>
        <title>{activeView === 'order_type' ? 'Select Order Type | POS (V2)' : 'POS (V2) | Cafe QR'}</title>
      </Head>

      {/* Order Type & Table Selection Screen */}
      {activeView === 'order_type' && needsOrderTypeModal && (
        <PosOrderTypeModal
          tables={tables}
          config={config}
          onSelect={handleOrderTypeSelected}
          onClose={() => router.push('/owner/dashboard')}
          onRefreshTables={fetchActiveTables}
          onPrintOrder={handlePrintOrder}
        />
      )}

      {/* Main POS Billing Screen */}
      {activeView === 'billing' && (
        <div style={{
          width: '100%',
          height: isDemo ? 'calc(100dvh - 96px)' : 'calc(100dvh - 60px)',
          minHeight: 0,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}>
          {selectedTable && (
            <PosSaleContainer
              initialBootstrap={bootstrapData}
              initialTable={selectedTable}
              config={config}
              initialCreditCustomers={creditCustomers}
              onBack={handleBackFromBilling}
              onOrderCreated={handleOrderCreated}
              onPrintOrder={handlePrintOrder}
            />
          )}
        </div>
      )}

      {printOrder && (
        <KotPrint
          order={printOrder}
          kind={printKind}
          autoPrint={true}
          onClose={() => setPrintOrder(null)}
          onPrint={handleLocalPrintDone}
        />
      )}

      <DemoActivateModal
        open={showDemoActivateModal}
        onClose={() => setShowDemoActivateModal(false)}
      />
    </DashboardLayout>
  );
}
