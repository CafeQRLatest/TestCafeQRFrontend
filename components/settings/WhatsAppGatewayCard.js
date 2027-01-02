import React, { useState, useEffect, useRef } from 'react';
import { 
  FaWhatsapp, 
  FaQrcode, 
  FaCheckCircle, 
  FaSyncAlt, 
  FaUnlink, 
  FaPaperPlane, 
  FaMobileAlt, 
  FaShieldAlt, 
  FaSpinner, 
  FaExclamationTriangle,
  FaFileInvoiceDollar,
  FaRedo
} from 'react-icons/fa';
import axios from 'axios';
import api, { getApiUrl } from '../../utils/api';

export default function WhatsAppGatewayCard({
  orgId,
  orgName,
  customSessionId,
  customTitle,
  customSubtitle,
  isFounder,
  founderKey,
}) {
  const [gatewayStatus, setGatewayStatus] = useState('CHECKING'); // 'CHECKING' | 'CONNECTED' | 'SCAN_QR' | 'DISCONNECTED'
  const [qrCodeUrl, setQrCodeUrl] = useState(null);
  const [connectedUser, setConnectedUser] = useState(null);
  const [loading, setLoading] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testSending, setTestSending] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState({ text: '', type: '' });
  const pollTimerRef = useRef(null);
  const isFetchingRef = useRef(false);

  const sessionId = customSessionId || (orgId && orgId !== '0' ? `org_${orgId}` : undefined);

  const isFounderMode = Boolean(
    isFounder ||
    customSessionId === 'cafeqr_official' ||
    (typeof window !== 'undefined' && window.location.pathname.startsWith('/founder'))
  );

  const getEffectiveFounderKey = () => {
    if (founderKey) return founderKey;
    if (typeof window !== 'undefined') {
      return sessionStorage.getItem('founder_key') || process.env.NEXT_PUBLIC_FOUNDER_KEY || '';
    }
    return '';
  };

  const getBaseApiUrl = () => {
    return getApiUrl().replace(/\/api\/?$/, '').replace(/\/+$/, '');
  };

  const getFounderHeaders = () => {
    const key = getEffectiveFounderKey();
    return key ? { 'X-Founder-Key': key } : {};
  };

  // Keep ref synchronized with current QR to prevent race conditions during polling
  const qrCodeUrlRef = useRef(qrCodeUrl);
  useEffect(() => {
    qrCodeUrlRef.current = qrCodeUrl;
  }, [qrCodeUrl]);

  const gatewayStatusRef = useRef(gatewayStatus);
  useEffect(() => {
    gatewayStatusRef.current = gatewayStatus;
  }, [gatewayStatus]);

  const fetchStatus = async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    try {
      const params = sessionId ? { sessionId } : {};
      let res;
      if (isFounderMode) {
        const url = `${getBaseApiUrl()}/api/v1/founder/whatsapp/status`;
        res = await axios.get(url, {
          params,
          headers: getFounderHeaders(),
        });
      } else {
        res = await api.get('/api/v1/whatsapp/status', { params });
      }
      const data = res.data?.data || res.data || {};
      
      const st = data.status || 'DISCONNECTED';
      setGatewayStatus(st);
      setConnectedUser(data.user || null);

      if (st === 'CONNECTED') {
        setQrCodeUrl(null);
      } else if (st === 'SCAN_QR' || st === 'CONNECTING' || data.hasQr) {
        // CRITICAL FIX: Only fetch QR if we do not already hold an active QR code on screen!
        // Re-fetching QR every 4 seconds cycles the ephemeral pairing token on WAHA,
        // which instantly invalidates the phone scan handshake with "Couldn't link device".
        if (!qrCodeUrlRef.current) {
          await fetchQr();
        }
      }
    } catch (err) {
      setGatewayStatus('DISCONNECTED');
      setQrCodeUrl(null);
      setConnectedUser(null);
    } finally {
      isFetchingRef.current = false;
    }
  };

  const fetchQr = async () => {
    try {
      const params = sessionId ? { sessionId } : {};
      let res;
      if (isFounderMode) {
        const url = `${getBaseApiUrl()}/api/v1/founder/whatsapp/qr`;
        res = await axios.get(url, {
          params,
          headers: getFounderHeaders(),
        });
      } else {
        res = await api.get('/api/v1/whatsapp/qr', { params });
      }
      const data = res.data?.data || res.data || {};
      if (data.qr) {
        setQrCodeUrl(data.qr);
        setGatewayStatus('SCAN_QR');
      } else if (data.status === 'CONNECTED') {
        setGatewayStatus('CONNECTED');
        setConnectedUser(data.user || null);
        setQrCodeUrl(null);
      } else if (data.status === 'DISCONNECTED') {
        setGatewayStatus('DISCONNECTED');
        setQrCodeUrl(null);
      }
    } catch (err) {
      console.warn('Failed to fetch WhatsApp QR', err);
      setGatewayStatus('DISCONNECTED');
    }
  };

  const handleConnectWhatsApp = async () => {
    setLoading(true);
    setFeedbackMsg({ text: '', type: '' });
    setGatewayStatus('CONNECTING');
    try {
      await fetchQr();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let alive = true;
    let timerId = null;

    const poll = async () => {
      if (!alive) return;
      const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
      if (isVisible) {
        await fetchStatus();
      }
      if (!alive) return;
      const currentSt = gatewayStatusRef.current;
      // Heartbeat: 6s when scanning/connecting (status check only, no QR re-request), 25s when connected
      const nextDelay = isVisible 
        ? ((currentSt === 'SCAN_QR' || currentSt === 'CONNECTING') ? 6000 : 25000)
        : 30000;
      timerId = setTimeout(poll, nextDelay);
    };

    fetchStatus();
    timerId = setTimeout(poll, 6000);

    return () => {
      alive = false;
      if (timerId) clearTimeout(timerId);
    };
  }, [sessionId]);

  const handleDisconnect = async () => {
    if (!window.confirm('Are you sure you want to unlink this WhatsApp number? Customers will not receive WhatsApp bills until re-linked.')) {
      return;
    }
    setLoading(true);
    setFeedbackMsg({ text: '', type: '' });
    try {
      if (isFounderMode) {
        const url = `${getBaseApiUrl()}/api/v1/founder/whatsapp/disconnect`;
        await axios.post(url, { sessionId }, {
          headers: getFounderHeaders(),
        });
      } else {
        await api.post('/api/v1/whatsapp/disconnect', { sessionId });
      }
      setGatewayStatus('DISCONNECTED');
      setConnectedUser(null);
      setQrCodeUrl(null);
      setFeedbackMsg({ text: 'WhatsApp unlinked successfully. You can now link a new number.', type: 'success' });
      fetchStatus();
    } catch (err) {
      setFeedbackMsg({ text: 'Failed to unlink WhatsApp session.', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  /**
   * Reset Session & Generate New QR:
   * Purges any stale / corrupted .sessions files on WAHA, then requests a fresh pairing socket.
   */
  const handleResetSession = async () => {
    setLoading(true);
    setQrCodeUrl(null);
    setGatewayStatus('CONNECTING');
    setFeedbackMsg({ text: 'Purging stale WAHA session files & clearing locks...', type: 'info' });
    try {
      if (isFounderMode) {
        const url = `${getBaseApiUrl()}/api/v1/founder/whatsapp/disconnect`;
        await axios.post(url, { sessionId }, {
          headers: getFounderHeaders(),
        });
      } else {
        await api.post('/api/v1/whatsapp/disconnect', { sessionId });
      }
      setFeedbackMsg({ text: 'Session purged successfully. Generating brand-new pairing QR...', type: 'success' });
      setTimeout(async () => {
        await fetchQr();
        setLoading(false);
      }, 1500);
    } catch (err) {
      setFeedbackMsg({ text: 'Failed to purge session on gateway.', type: 'error' });
      setLoading(false);
    }
  };

  const handleManualRefreshQr = async () => {
    setLoading(true);
    try {
      await fetchQr();
    } finally {
      setLoading(false);
    }
  };


  const handleSendTest = async (e) => {
    e.preventDefault();
    if (!testPhone || testPhone.trim().length < 10) {
      setFeedbackMsg({ text: 'Please enter a valid 10-digit mobile number.', type: 'error' });
      return;
    }
    setTestSending(true);
    setFeedbackMsg({ text: '', type: '' });
    try {
      let res;
      if (isFounderMode) {
        const url = `${getBaseApiUrl()}/api/v1/founder/whatsapp/test`;
        res = await axios.post(url, { phone: testPhone.trim(), sessionId }, {
          headers: getFounderHeaders(),
        });
      } else {
        res = await api.post('/api/v1/whatsapp/test', { phone: testPhone.trim(), sessionId });
      }
      const data = res.data?.data || res.data || {};
      if (data.success !== false) {
        setFeedbackMsg({ text: `✓ Test receipt sent successfully to +${testPhone}!`, type: 'success' });
        setTestPhone('');
      } else {
        let errMsg = data.message || 'Failed to send test message.';
        try {
          const match = errMsg.match(/\{.*\}$/);
          if (match) {
            const parsed = JSON.parse(match[0]);
            if (parsed.message) errMsg = parsed.message;
          }
        } catch (_) {}
        setFeedbackMsg({ text: errMsg, type: 'error' });
      }
    } catch (err) {
      let errMsg = err.response?.data?.message || err.message || 'Error sending test message.';
      try {
        const match = errMsg.match(/\{.*\}$/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          if (parsed.message) errMsg = parsed.message;
        }
      } catch (_) {}
      setFeedbackMsg({ text: errMsg, type: 'error' });
    } finally {
      setTestSending(false);
    }
  };

  const handleHealContact = async () => {
    if (!testPhone || testPhone.trim().length < 10) {
      setFeedbackMsg({ text: 'Please enter a 10-digit customer mobile number to heal session.', type: 'error' });
      return;
    }
    setTestSending(true);
    setFeedbackMsg({ text: '', type: '' });
    try {
      let res;
      if (isFounderMode) {
        const url = `${getBaseApiUrl()}/api/v1/founder/whatsapp/clear-contact-session`;
        res = await axios.post(url, { phone: testPhone.trim(), sessionId }, {
          headers: getFounderHeaders(),
        });
      } else {
        res = await api.post('/api/v1/whatsapp/clear-contact-session', { phone: testPhone.trim(), sessionId });
      }
      const data = res.data?.data || res.data || {};
      setFeedbackMsg({ 
        text: `✓ Signal session reset for +${testPhone}. Next message will re-negotiate fresh encryption keys.`, 
        type: 'success' 
      });
    } catch (err) {
      setFeedbackMsg({ text: err.response?.data?.message || 'Failed to refresh contact session.', type: 'error' });
    } finally {
      setTestSending(false);
    }
  };

  const isConnected = gatewayStatus === 'CONNECTED';
  const isScanQr = gatewayStatus === 'SCAN_QR' || !!qrCodeUrl;

  return (
    <div className="wa-gateway-container">
      {/* Header bar */}
      <div className="wa-card-header">
        <div className="wa-header-brand">
          <div className="wa-logo-box">
            <FaWhatsapp size={24} color="#ffffff" />
          </div>
          <div className="wa-header-text">
            <div className="wa-title-row">
              <h3>{customTitle || 'WhatsApp Digital Bill Delivery'}</h3>
              {orgName && (
                <span className="wa-branch-pill">
                  📍 {orgName}
                </span>
              )}
              <span className={`wa-status-pill ${gatewayStatus.toLowerCase()}`}>
                <span className="wa-pulse-dot" />
                {gatewayStatus === 'CHECKING' && 'Checking...'}
                {gatewayStatus === 'CONNECTING' && 'Initializing Gateway...'}
                {gatewayStatus === 'CONNECTED' && 'Connected & Active'}
                {gatewayStatus === 'SCAN_QR' && 'Ready to Scan'}
                {gatewayStatus === 'DISCONNECTED' && 'Offline / Unlinked'}
              </span>
            </div>
            <p>{customSubtitle || 'Automatically sends branded tax invoices to customer WhatsApp numbers upon order settlement free of cost.'}</p>
          </div>
        </div>
        <button 
          className="wa-refresh-btn" 
          onClick={() => { setLoading(true); fetchStatus().finally(() => setLoading(false)); }}
          title="Refresh status"
          disabled={loading}
        >
          <FaSyncAlt className={loading ? 'spinning' : ''} size={13} />
          <span className="wa-refresh-label">Refresh</span>
        </button>
      </div>

      {/* Feedback banner */}
      {feedbackMsg.text && (
        <div className={`wa-alert-banner ${feedbackMsg.type}`}>
          {feedbackMsg.type === 'success' ? <FaCheckCircle size={14} /> : <FaExclamationTriangle size={14} />}
          <span>{feedbackMsg.text}</span>
        </div>
      )}

      {/* Main Content Body */}
      <div className="wa-card-body">
        {isConnected ? (
          /* ───────── STATE 1: CONNECTED ───────── */
          <div className="wa-connected-panel">
            <div className="wa-connected-details">
              <div className="wa-avatar-ring">
                <FaCheckCircle size={36} color="#10b981" />
              </div>
              <div className="wa-connected-info">
                <h4>WhatsApp Linked Successfully</h4>
                <div className="wa-meta-badge">
                  <span>Linked Number:</span>
                  <strong>+{connectedUser?.phone || 'Cafe QR Official'}</strong>
                </div>
                <p className="wa-desc">
                  {customSessionId === 'cafeqr_official'
                    ? 'Official Cafe QR WhatsApp number linked for sending system OTPs for Client signups, logins, and Customer table & delivery orders.'
                    : 'Every order settled in POS Sales, Live Orders, or Credit Settlements with a customer phone will automatically receive a digital receipt.'}
                </p>
              </div>
            </div>

            {/* Test Send Form */}
            <div className="wa-test-box">
              <div className="wa-test-label">
                <FaPaperPlane size={12} color="#059669" />
                <span>Test WhatsApp Receipt:</span>
              </div>
              <form className="wa-test-form" onSubmit={handleSendTest}>
                <input 
                  type="tel"
                  placeholder="Enter 10-digit customer phone"
                  value={testPhone}
                  onChange={e => setTestPhone(e.target.value)}
                  maxLength={13}
                  disabled={testSending}
                />
                <button type="submit" disabled={testSending || !testPhone.trim()} className="wa-btn-test">
                  {testSending ? <FaSpinner className="spinning" size={12} /> : <FaPaperPlane size={12} />}
                  <span>{testSending ? 'Sending...' : 'Send Test Bill'}</span>
                </button>
                <button 
                  type="button" 
                  onClick={handleHealContact} 
                  disabled={testSending || !testPhone.trim()} 
                  className="wa-btn-heal"
                  title="Resets encryption key ratchet for this contact if recipient sees 'Waiting for this message'"
                >
                  <FaSyncAlt size={11} className={testSending ? 'spinning' : ''} />
                  <span>Heal Session</span>
                </button>
              </form>
              <div className="wa-e2ee-hint">
                💡 <em>If recipient sees &ldquo;Waiting for this message&rdquo;: keep your restaurant phone online with WhatsApp open for 1-2 minutes to complete multi-device encryption sync, or click &ldquo;Heal Session&rdquo;.</em>
              </div>
            </div>

            {/* Unlink Action */}
            <div className="wa-disconnect-row">
              <button 
                type="button" 
                className="wa-btn-unlink" 
                onClick={handleDisconnect} 
                disabled={loading}
              >
                <FaUnlink size={12} />
                <span>Unlink / Switch Number</span>
              </button>
            </div>
          </div>
        ) : (
          /* ───────── STATE 2: SCAN QR OR CONNECTING ───────── */
          <div className="wa-setup-grid">
            {/* Left: Step-by-Step Instructions */}
            <div className="wa-instructions-panel">
              <h4 className="wa-step-title">
                <FaMobileAlt size={15} color="#25D366" />
                <span>Link WhatsApp in 3 steps</span>
              </h4>
              <ol className="wa-steps-list">
                <li>
                  <span className="step-num">1</span>
                  <div className="step-content">
                    <strong>Open WhatsApp</strong> on the cafe&apos;s phone.
                  </div>
                </li>
                <li>
                  <span className="step-num">2</span>
                  <div className="step-content">
                    Tap <strong>Settings</strong> (iPhone) or <strong>⋮ More options</strong> (Android), then tap <strong>Linked Devices</strong>.
                  </div>
                </li>
                <li>
                  <span className="step-num">3</span>
                  <div className="step-content">
                    Tap <strong>Link a Device</strong> and point your camera at the QR code on the right.
                  </div>
                </li>
              </ol>

              <div className="wa-security-note">
                <FaShieldAlt size={14} color="#64748b" />
                <span>100% Free & Secure. Messages route directly through your restaurant&apos;s WhatsApp Web session with zero per-message charges.</span>
              </div>
            </div>

            {/* Right: Live QR Code Display */}
            <div className="wa-qr-display-panel">
              <div className="wa-qr-frame">
                {isScanQr && qrCodeUrl ? (
                  <div className="wa-qr-wrapper">
                    <img src={qrCodeUrl} alt="WhatsApp QR Code" className="wa-qr-img" />
                    <div className="wa-qr-scan-badge">
                      <FaQrcode size={12} />
                      <span>Scan to Connect</span>
                    </div>
                  </div>
                ) : gatewayStatus === 'CONNECTING' || gatewayStatus === 'SCAN_QR' ? (
                  <div className="wa-qr-placeholder">
                    <FaSpinner size={22} className="spinning" color="#25D366" />
                    <p className="wa-qr-loading-text">
                      {gatewayStatus === 'CONNECTING' ? 'Initializing WhatsApp session...' : 'Generating QR code...'}
                    </p>
                    <small>Point your WhatsApp camera at the code once generated</small>
                  </div>
                ) : gatewayStatus === 'CHECKING' ? (
                  <div className="wa-qr-placeholder">
                    <FaSpinner size={22} className="spinning" color="#64748b" />
                    <p className="wa-qr-loading-text">Checking WhatsApp status...</p>
                  </div>
                ) : (
                  <div className="wa-qr-placeholder">
                    <FaQrcode size={28} color="#64748b" />
                    <p className="wa-qr-loading-text">Not Connected</p>
                    <button
                      type="button"
                      onClick={handleConnectWhatsApp}
                      className="wa-btn-test"
                      disabled={loading}
                    >
                      <FaWhatsapp size={14} />
                      <span>Connect WhatsApp</span>
                    </button>
                    <small>Generate a QR code only when you are ready to scan</small>
                  </div>
                )}
              </div>

              {/* Controls directly under QR code */}
              {(isScanQr || gatewayStatus === 'CONNECTING') && (
                <div className="wa-qr-controls">
                  <button 
                    type="button" 
                    onClick={handleManualRefreshQr}
                    className="wa-btn-qr-action refresh"
                    disabled={loading}
                    title="Refresh QR code if expired"
                  >
                    <FaSyncAlt size={11} className={loading ? 'spinning' : ''} />
                    <span>Refresh QR</span>
                  </button>
                  <button 
                    type="button" 
                    onClick={handleResetSession}
                    className="wa-btn-qr-action reset"
                    disabled={loading}
                    title="Purge session files and start a brand-new pairing attempt"
                  >
                    <FaRedo size={11} className={loading ? 'spinning' : ''} />
                    <span>Reset Session &amp; New QR</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <style jsx>{`
        .wa-gateway-container {
          background: #ffffff;
          border-radius: 0;
          border: none;
          box-shadow: none;
          overflow: hidden;
          margin-bottom: 0;
          width: 100%;
          box-sizing: border-box;
          font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
          transition: all 0.2s ease;
        }

        .wa-card-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 16px 20px;
          background: #ffffff;
          border-bottom: 1px solid #f1f5f9;
          gap: 16px;
        }

        .wa-header-brand {
          display: flex;
          align-items: center;
          gap: 14px;
          flex: 1;
          min-width: 0;
        }

        .wa-logo-box {
          width: 36px;
          height: 36px;
          border-radius: 10px;
          background: linear-gradient(135deg, #25D366 0%, #128C7E 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          box-shadow: 0 4px 12px rgba(37, 211, 102, 0.25);
        }

        .wa-header-text {
          flex: 1;
          min-width: 0;
        }

        .wa-title-row {
          display: flex;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
          margin-bottom: 3px;
        }

        .wa-title-row h3 {
          margin: 0;
          font-size: 16px;
          font-weight: 800;
          color: #0f172a;
          letter-spacing: -0.01em;
        }

        .wa-header-text p {
          margin: 0;
          font-size: 12.5px;
          color: #64748b;
          line-height: 1.4;
        }

        .wa-branch-pill {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 3px 9px;
          border-radius: 6px;
          background: #e0f2fe;
          color: #0369a1;
          font-size: 11.5px;
          font-weight: 700;
          border: 1px solid #bae6fd;
        }

        .wa-status-pill {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 4px 10px;
          border-radius: 100px;
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.03em;
        }

        .wa-status-pill.connected {
          background: #ecfdf5;
          color: #059669;
          border: 1px solid #a7f3d0;
        }

        .wa-status-pill.scan_qr {
          background: #fffbeb;
          color: #d97706;
          border: 1px solid #fde68a;
        }

        .wa-status-pill.connecting {
          background: #eff6ff;
          color: #2563eb;
          border: 1px solid #bfdbfe;
        }

        .wa-status-pill.disconnected,
        .wa-status-pill.checking {
          background: #f1f5f9;
          color: #64748b;
          border: 1px solid #e2e8f0;
        }

        .wa-pulse-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: currentColor;
          display: inline-block;
          animation: wa-pulse 1.8s infinite;
        }

        @keyframes wa-pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.4; transform: scale(0.85); }
        }

        .wa-refresh-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 8px 14px;
          border-radius: 9px;
          background: #ffffff;
          border: 1.5px solid #cbd5e1;
          color: #334155;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.2s;
          white-space: nowrap;
          flex-shrink: 0;
        }

        .wa-refresh-btn:hover {
          background: #f8fafc;
          border-color: #94a3b8;
          color: #0f172a;
        }

        .wa-alert-banner {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 18px;
          font-size: 12.5px;
          font-weight: 600;
        }

        .wa-alert-banner.success {
          background: #ecfdf5;
          color: #065f46;
          border-bottom: 1px solid #a7f3d0;
        }

        .wa-alert-banner.error {
          background: #fef2f2;
          color: #991b1b;
          border-bottom: 1px solid #fecaca;
        }

        .wa-card-body {
          padding: 20px;
          box-sizing: border-box;
          width: 100%;
        }

        /* Responsive Setup Grid */
        .wa-setup-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 240px;
          gap: 32px;
          align-items: center;
        }

        .wa-step-title {
          display: flex;
          align-items: center;
          gap: 8px;
          margin: 0 0 12px 0;
          font-size: 13px;
          font-weight: 700;
          color: #0f172a;
        }

        .wa-steps-list {
          list-style: none;
          padding: 0;
          margin: 0 0 14px 0;
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .wa-steps-list li {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          font-size: 12.5px;
          color: #475569;
          line-height: 1.45;
        }

        .step-num {
          width: 20px;
          height: 20px;
          font-size: 11px;
          border-radius: 50%;
          background: #f1f5f9;
          color: #0f172a;
          font-weight: 800;
          font-size: 12px;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          border: 1px solid #e2e8f0;
        }

        .step-content strong {
          color: #0f172a;
        }

        .wa-security-note {
          display: flex;
          align-items: flex-start;
          gap: 6px;
          font-size: 11.5px;
          color: #94a3b8;
          line-height: 1.4;
        }

        /* QR Frame */
        .wa-qr-display-panel {
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          gap: 12px;
          width: 100%;
          min-width: 0;
          padding-left: 32px;
          border-left: 1px solid #f1f5f9;
          box-sizing: border-box;
        }

        .wa-qr-frame {
          width: min(208px, 80vw);
          aspect-ratio: 1/1;
          background: #ffffff;
          border: 1.5px dashed #cbd5e1;
          border-radius: 14px;
          padding: 10px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          position: relative;
        }

        .wa-qr-wrapper {
          width: 100%;
          height: 100%;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 8px;
        }

        .wa-qr-img {
          width: 100%;
          height: 100%;
          max-width: 210px;
          max-height: 210px;
          object-fit: contain;
          border-radius: 8px;
        }

        .wa-qr-scan-badge {
          display: flex;
          align-items: center;
          gap: 6px;
          background: #f0fdf4;
          color: #166534;
          border: 1px solid #bbf7d0;
          border-radius: 100px;
          padding: 3px 10px;
          font-size: 11px;
          font-weight: 700;
        }

        .wa-qr-placeholder {
          text-align: center;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 10px;
          padding: 16px;
        }

        .wa-qr-loading-text {
          margin: 0;
          font-size: 13px;
          font-weight: 700;
          color: #334155;
        }

        .wa-qr-placeholder small {
          font-size: 11px;
          color: #94a3b8;
          max-width: 180px;
        }

        .wa-qr-controls {
          display: flex;
          flex-direction: column;
          gap: 8px;
          width: 100%;
          max-width: 208px;
          margin-top: 0;
        }

        .wa-btn-qr-action {
          flex: 1;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          padding: 8px 10px;
          border-radius: 8px;
          font-size: 11.5px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.2s;
          white-space: nowrap;
        }

        .wa-btn-qr-action.refresh {
          background: #f8fafc;
          border: 1px solid #cbd5e1;
          color: #475569;
        }

        .wa-btn-qr-action.refresh:hover:not(:disabled) {
          background: #f1f5f9;
          color: #0f172a;
        }

        .wa-btn-qr-action.reset {
          background: #fff7ed;
          border: 1px solid #fed7aa;
          color: #c2410c;
        }

        .wa-btn-qr-action.reset:hover:not(:disabled) {
          background: #ffedd5;
          color: #9a3412;
        }

        .wa-btn-qr-action:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        /* Connected Panel */
        .wa-connected-panel {
          display: flex;
          flex-direction: column;
          gap: 20px;
        }

        .wa-connected-details {
          display: flex;
          align-items: center;
          gap: 16px;
          background: #f0fdf4;
          border: 1.5px solid #bbf7d0;
          border-radius: 14px;
          padding: 16px 20px;
        }

        .wa-avatar-ring {
          flex-shrink: 0;
        }

        .wa-connected-info h4 {
          margin: 0 0 4px 0;
          font-size: 15px;
          font-weight: 800;
          color: #065f46;
        }

        .wa-meta-badge {
          font-size: 12.5px;
          color: #047857;
          display: flex;
          gap: 6px;
          align-items: center;
          margin-bottom: 4px;
        }

        .wa-meta-badge strong {
          font-family: monospace;
          font-size: 13.5px;
        }

        .wa-desc {
          margin: 0;
          font-size: 12px;
          color: #047857;
          opacity: 0.9;
        }

        /* Test Box */
        .wa-test-box {
          background: #fafbfc;
          border: 1px solid #e2e8f0;
          border-radius: 12px;
          padding: 14px 18px;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        .wa-test-label {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 12px;
          font-weight: 700;
          color: #334155;
          text-transform: uppercase;
          letter-spacing: 0.02em;
        }

        .wa-test-form {
          display: flex;
          gap: 10px;
          align-items: center;
        }

        .wa-test-form input {
          flex: 1;
          min-width: 0;
          padding: 9px 14px;
          border-radius: 8px;
          border: 1.5px solid #cbd5e1;
          font-size: 13px;
          outline: none;
          transition: border-color 0.2s;
        }

        .wa-test-form input:focus {
          border-color: #25D366;
          box-shadow: 0 0 0 3px rgba(37, 211, 102, 0.1);
        }

        .wa-btn-test {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 9px 16px;
          border-radius: 8px;
          background: #10b981;
          color: #ffffff;
          border: none;
          font-size: 12.5px;
          font-weight: 700;
          cursor: pointer;
          transition: background 0.2s;
          white-space: nowrap;
        }

        .wa-btn-test:hover:not(:disabled) {
          background: #059669;
        }

        .wa-btn-test:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .wa-btn-heal {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 9px 14px;
          border-radius: 8px;
          background: #f1f5f9;
          color: #475569;
          border: 1.5px solid #cbd5e1;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.2s;
          white-space: nowrap;
        }

        .wa-btn-heal:hover:not(:disabled) {
          background: #e2e8f0;
          color: #0f172a;
          border-color: #94a3b8;
        }

        .wa-btn-heal:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .wa-e2ee-hint {
          font-size: 11.5px;
          color: #64748b;
          line-height: 1.4;
          margin-top: 4px;
        }

        .wa-disconnect-row {
          display: flex;
          justify-content: flex-end;
        }

        .wa-btn-unlink {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 7px 14px;
          border-radius: 8px;
          background: #ffffff;
          border: 1px solid #fca5a5;
          color: #dc2626;
          font-size: 11.5px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.2s;
        }

        .wa-btn-unlink:hover {
          background: #fef2f2;
          border-color: #ef4444;
        }

        .spinning {
          animation: wa-spin 1s linear infinite;
        }

        @keyframes wa-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }

        /* ───────── UNIVERSAL RESPONSIVE BREAKPOINTS ───────── */
        @media (max-width: 960px) {
          .wa-setup-grid {
            grid-template-columns: 1fr;
            gap: 20px;
          }
          .wa-qr-display-panel {
            order: -1;
            padding-left: 0;
            border-left: none;
          }
          .wa-qr-controls {
            flex-direction: row;
            max-width: 320px;
          }
          .wa-test-form {
            flex-wrap: wrap;
          }
          .wa-test-form input {
            flex: 1 1 100%;
          }
        }

        @media (max-width: 768px) {
          .wa-card-header {
            align-items: flex-start;
            padding: 14px 16px;
          }
          .wa-refresh-btn {
            padding: 8px;
            border-radius: 9px;
          }
          .wa-refresh-label {
            display: none;
          }
          .wa-card-body {
            padding: 16px;
          }
          .wa-setup-grid {
            grid-template-columns: 1fr;
            gap: 16px;
          }
          .wa-qr-display-panel {
            order: -1; /* Display QR above instructions on mobile for fast scanning */
            padding-left: 0;
            border-left: none;
          }
          .wa-qr-frame {
            width: min(190px, 75vw);
          }
          .wa-connected-details {
            flex-direction: column;
            text-align: center;
            align-items: center;
          }
          .wa-test-form {
            flex-direction: column;
            align-items: stretch;
          }
          .wa-btn-test {
            justify-content: center;
          }
          .wa-disconnect-row {
            justify-content: center;
          }
        }

        @media (max-width: 400px) {
          .wa-title-row h3 {
            font-size: 14.5px;
          }
          .wa-header-text p {
            font-size: 12px;
          }
          .wa-qr-frame {
            width: 100%;
            max-width: 200px;
          }
          .wa-qr-controls {
            flex-direction: column;
            max-width: 208px;
          }
          .wa-card-header {
            flex-wrap: wrap;
          }
        }
      `}</style>
    </div>
  );
}
