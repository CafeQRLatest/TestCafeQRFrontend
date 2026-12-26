import React, { useCallback, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import {
  FaBarcode,
  FaBluetooth,
  FaBroadcastTower,
  FaCheckCircle,
  FaChevronDown,
  FaExclamationTriangle,
  FaKeyboard,
  FaPlug,
  FaUsb,
} from 'react-icons/fa';
import { Capacitor } from '@capacitor/core';
import NiceSelect from '../NiceSelect';
import {
  DEFAULT_SCANNER_CONFIG,
  getScannerConfig,
  saveScannerConfig,
} from '../CounterSale/hooks/useBarcodeScanner';
import {
  connectSerialScanner,
  disconnectSerialScanner,
  isWebSerialSupported,
  subscribeSerialScans,
} from '../../utils/serialScanner';

const INTENT_PRESETS = [
  {
    value: 'ZEBRA',
    label: 'Zebra DataWedge',
    action: 'com.cafeqr.scanner.ACTION_SCAN',
    extra: 'com.symbol.datawedge.data_string',
  },
  {
    value: 'HONEYWELL',
    label: 'Honeywell ScanWedge',
    action: 'com.honeywell.decode.intent.action.EDIT_DATA',
    extra: 'data',
  },
  {
    value: 'NEWLAND',
    label: 'Newland NLS',
    action: 'nlscan.action.SCANNER_RESULT',
    extra: 'SCAN_BARCODE1',
  },
  {
    value: 'UROVO',
    label: 'Urovo',
    action: 'android.intent.ACTION_DECODE_DATA',
    extra: 'barcode_string',
  },
  {
    value: 'SUNMI',
    label: 'Sunmi L2 / Built-in Scanner',
    action: 'com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED',
    extra: 'data',
  },
  {
    value: 'IMIN',
    label: 'iMin Scanner',
    action: 'com.imin.scanner.api.ACTION_SCANNER_DATA',
    extra: 'decode_data_str',
  },
  {
    value: 'CUSTOM',
    label: 'Custom Broadcast Intent',
    action: '',
    extra: '',
  },
];

const TERMINATOR_OPTIONS = [
  { value: 'ENTER', label: 'Enter (Default)' },
  { value: 'TAB', label: 'Tab' },
  { value: 'ENTER_TAB', label: 'Enter + Tab' },
  { value: 'IDLE', label: 'Idle timeout (no suffix)' },
];

const isNativeAndroid = () => {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
};

function terminatorsToMode(terminators, idleFlushMs) {
  const arr = Array.isArray(terminators) ? terminators : ['Enter'];
  if (arr.includes('IDLE') || (Number(idleFlushMs) > 0 && arr.length === 0)) return 'IDLE';
  const hasEnter = arr.includes('Enter');
  const hasTab = arr.includes('Tab');
  if (hasEnter && hasTab) return 'ENTER_TAB';
  if (hasTab) return 'TAB';
  return 'ENTER';
}

function modeToTerminators(mode) {
  if (mode === 'TAB') return ['Tab'];
  if (mode === 'ENTER_TAB') return ['Enter', 'Tab'];
  if (mode === 'IDLE') return ['IDLE'];
  return ['Enter'];
}

export default function BarcodeScannerSettings({ enabled }) {
  const [cfg, setCfg] = useState(DEFAULT_SCANNER_CONFIG);
  const [savedFlash, setSavedFlash] = useState(false);
  const [showAdvancedHid, setShowAdvancedHid] = useState(false);
  const [testListening, setTestListening] = useState(false);
  const [lastScan, setLastScan] = useState(null);
  const [intentStatus, setIntentStatus] = useState('');
  const [btStatus, setBtStatus] = useState('');
  const [serialStatus, setSerialStatus] = useState('');
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialSupported, setSerialSupported] = useState(false);
  const flashTimer = useRef(null);
  const testListenerHandle = useRef(null);

  useEffect(() => {
    const initial = getScannerConfig();
    setCfg(initial);
    if (initial.prefix || initial.suffix || Number(initial.idleFlushMs) > 0) {
      setShowAdvancedHid(true);
    }
    setSerialSupported(isWebSerialSupported());

    return () => {
      clearTimeout(flashTimer.current);
      if (testListenerHandle.current?.remove) {
        testListenerHandle.current.remove().catch(() => {});
        testListenerHandle.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const unsubscribe = subscribeSerialScans((code) => {
      setLastScan({
        code,
        symbology: '',
        source: 'web-serial',
        action: '',
        time: new Date().toLocaleTimeString(),
      });
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  const updateCfg = useCallback((patch) => {
    setCfg((prev) => {
      const next = { ...prev, ...patch };
      saveScannerConfig(next);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('cafeqr-scanner-config-changed'));
      }
      return getScannerConfig();
    });
    setSavedFlash(true);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setSavedFlash(false), 1800);
  }, []);

  const terminatorMode = terminatorsToMode(cfg.terminators, cfg.idleFlushMs);

  const handleTerminatorChange = (mode) => {
    const terminators = modeToTerminators(mode);
    const patch = { terminators };
    if (mode === 'IDLE' && !(Number(cfg.idleFlushMs) > 0)) {
      patch.idleFlushMs = 120;
      setShowAdvancedHid(true);
    } else if (mode !== 'IDLE') {
      patch.idleFlushMs = 0;
    }
    updateCfg(patch);
  };

  const handlePresetChange = (presetKey) => {
    const found = INTENT_PRESETS.find((p) => p.value === presetKey);
    if (!found || presetKey === 'CUSTOM') {
      updateCfg({ intentPreset: presetKey });
      return;
    }
    updateCfg({
      intentPreset: presetKey,
      intentAction: found.action,
      intentExtra: found.extra,
    });
  };

  const toggleTestScanListener = async () => {
    const DeviceScanner = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.DeviceScanner : null;
    if (testListening) {
      try {
        if (testListenerHandle.current?.remove) {
          await testListenerHandle.current.remove();
        }
        testListenerHandle.current = null;
        if (DeviceScanner?.stopIntentListener && !cfg.intentEnabled) {
          await DeviceScanner.stopIntentListener();
        }
      } catch {
        // ignore stop errors
      }
      setTestListening(false);
      setIntentStatus('Test listener stopped.');
      return;
    }

    if (!DeviceScanner) {
      setIntentStatus('Open this screen inside the CafeQR Android app to test hardware Broadcast Intents.');
      return;
    }

    try {
      const handle = await DeviceScanner.addListener('hardwareScan', (ev) => {
        setLastScan({
          code: ev?.code || '',
          symbology: ev?.symbology || '',
          source: ev?.source || 'intent',
          action: ev?.action || '',
          time: new Date().toLocaleTimeString(),
        });
      });
      testListenerHandle.current = handle;
      const preset = INTENT_PRESETS.find((p) => p.value === cfg.intentPreset);
      const actions = (cfg.intentAction || preset?.action || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const dataExtras = (cfg.intentExtra || preset?.extra || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      await DeviceScanner.startIntentListener({
        preset: cfg.intentPreset || 'ZEBRA',
        actions,
        dataExtras,
      });
      setTestListening(true);
      setIntentStatus('Listening for Android scan broadcasts...');
    } catch (err) {
      setIntentStatus(`Could not start intent test listener: ${err?.message || String(err)}`);
    }
  };

  const pickAndConnectBtScanner = async () => {
    try {
      const plugins = typeof window !== 'undefined' ? window.Capacitor?.Plugins : null;
      const DevicePrinter = plugins?.DevicePrinter;
      const DeviceScanner = plugins?.DeviceScanner;
      if (!DevicePrinter || !DeviceScanner) {
        throw new Error('Open this page inside the CafeQR Android app to pair a Bluetooth SPP scanner.');
      }
      await DevicePrinter.ensurePermissions();
      const pick = await DevicePrinter.pickPrinter();
      const address = pick?.address?.trim();
      if (!address) throw new Error('No Bluetooth device selected.');
      try {
        await DevicePrinter.pairDevice({ address });
      } catch {
        // already bonded
      }
      await DeviceScanner.connectBtScanner({ address });
      updateCfg({
        btSppEnabled: true,
        btSppAddress: address,
        btSppName: pick?.name || address,
      });
      setBtStatus(`Connected to ${pick?.name || address}`);
    } catch (err) {
      setBtStatus(`BT scanner error: ${err?.message || String(err)}`);
    }
  };

  const disconnectBtScanner = async () => {
    try {
      const DeviceScanner = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.DeviceScanner : null;
      if (DeviceScanner?.disconnectBtScanner) {
        await DeviceScanner.disconnectBtScanner();
      }
      setBtStatus('Bluetooth SPP scanner disconnected.');
    } catch (err) {
      setBtStatus(`Disconnect error: ${err?.message || String(err)}`);
    }
  };

  const handleConnectSerial = async () => {
    try {
      setSerialStatus('Requesting USB serial port...');
      await connectSerialScanner({
        baudRate: Number(cfg.webSerialBaudRate) || 9600,
        onScan: (code) => {
          setLastScan({
            code,
            symbology: '',
            source: 'web-serial',
            action: '',
            time: new Date().toLocaleTimeString(),
          });
        },
        onError: (err) => {
          setSerialStatus(`Serial error: ${err?.message || String(err)}`);
          setSerialConnected(false);
        },
        onDisconnect: () => {
          setSerialStatus('USB serial scanner disconnected.');
          setSerialConnected(false);
        },
      });
      updateCfg({ webSerialEnabled: true });
      setSerialConnected(true);
      setSerialStatus(`Connected via Web Serial @ ${Number(cfg.webSerialBaudRate) || 9600} baud.`);
    } catch (err) {
      setSerialConnected(false);
      setSerialStatus(`Serial connection failed: ${err?.message || String(err)}`);
    }
  };

  const handleDisconnectSerial = async () => {
    try {
      await disconnectSerialScanner();
      setSerialConnected(false);
      setSerialStatus('USB serial scanner disconnected.');
    } catch (err) {
      setSerialStatus(`Disconnect error: ${err?.message || String(err)}`);
    }
  };

  return (
    <Card>
      <CardHead>
        <HeadIcon><FaBarcode size={18} /></HeadIcon>
        <div className="head-text">
          <div className="title-row">
            <h3>Barcode Scanner</h3>
            <StatusPill $on={enabled}>
              <i /> {enabled ? 'On for this branch' : 'Off for this branch'}
            </StatusPill>
          </div>
          <p>Configure USB/Bluetooth HID keyboard-wedge scanners, Android DataWedge/Intent engines, BT SPP scanners, and Chrome/Edge Web Serial scanners.</p>
        </div>
      </CardHead>

      {!enabled && (
        <Banner>
          <FaExclamationTriangle size={13} />
          <span>Barcode Scanner is turned off. Switch it on in <b>Configuration → Barcode Scanner</b>, then press <b>Save</b>.</span>
        </Banner>
      )}

      {/* ── 1. HID Keyboard-Wedge ─────────────────────────────────────── */}
      <Section>
        <SectionTitle>
          <Step>1</Step>
          <div>
            <strong><FaKeyboard size={12} style={{ marginRight: 6 }} />HID Keyboard-Wedge (USB / Bluetooth HID)</strong>
            <span>Works out of the box on Android, Windows, and Web. Adjust only if your scanner uses Tab, slow Bluetooth keystrokes, or prefixes/suffixes.</span>
          </div>
          <SavedTag $show={savedFlash}><FaCheckCircle size={11} /> Saved</SavedTag>
        </SectionTitle>

        <FieldGrid>
          <div className="input-group">
            <label className="group-lbl">Scan terminator</label>
            <NiceSelect
              options={TERMINATOR_OPTIONS}
              value={terminatorMode}
              onChange={handleTerminatorChange}
            />
            <small className="field-hint">Most scanners send Enter after the barcode.</small>
          </div>

          <div className="input-group">
            <label className="group-lbl">Max key interval (ms)</label>
            <input
              type="number"
              className="form-input"
              min={20}
              max={500}
              value={cfg.maxIntervalMs ?? 80}
              onChange={(e) => updateCfg({ maxIntervalMs: Math.max(20, Number(e.target.value) || 80) })}
            />
            <small className="field-hint">Default 80 ms. Increase to 150 ms for slower Bluetooth HID scanners.</small>
          </div>

          <div className="input-group">
            <label className="group-lbl">Minimum barcode length</label>
            <input
              type="number"
              className="form-input"
              min={1}
              max={32}
              value={cfg.minLength ?? 3}
              onChange={(e) => updateCfg({ minLength: Math.max(1, Number(e.target.value) || 3) })}
            />
            <small className="field-hint">Default 3 characters.</small>
          </div>
        </FieldGrid>

        <Row style={{ marginTop: 14 }}>
          <RowText>
            <b>Allow scanning inside other text inputs</b>
            <span>Off by default (search box only). Turn on only if cashiers scan while focused inside form fields.</span>
          </RowText>
          <Switch
            type="button"
            role="switch"
            aria-checked={Boolean(cfg.allowInInputs)}
            $on={Boolean(cfg.allowInInputs)}
            onClick={() => updateCfg({ allowInInputs: !cfg.allowInInputs })}
          >
            <i />
          </Switch>
        </Row>

        <AdvancedToggle type="button" onClick={() => setShowAdvancedHid((v) => !v)} $open={showAdvancedHid}>
          Prefix / suffix stripping &amp; idle timeout <FaChevronDown size={10} />
        </AdvancedToggle>

        {showAdvancedHid && (
          <FieldGrid style={{ marginTop: 12 }}>
            <div className="input-group">
              <label className="group-lbl">Strip prefix</label>
              <input
                type="text"
                className="form-input mono"
                value={cfg.prefix || ''}
                placeholder="Optional prefix (e.g. STX)"
                onChange={(e) => updateCfg({ prefix: e.target.value })}
              />
            </div>
            <div className="input-group">
              <label className="group-lbl">Strip suffix</label>
              <input
                type="text"
                className="form-input mono"
                value={cfg.suffix || ''}
                placeholder="Optional suffix"
                onChange={(e) => updateCfg({ suffix: e.target.value })}
              />
            </div>
            <div className="input-group">
              <label className="group-lbl">Idle flush timeout (ms)</label>
              <input
                type="number"
                className="form-input"
                min={0}
                max={1000}
                value={cfg.idleFlushMs ?? 0}
                onChange={(e) => updateCfg({ idleFlushMs: Math.max(0, Number(e.target.value) || 0) })}
              />
              <small className="field-hint">Set &gt; 0 (e.g. 120 ms) for scanners with no Enter/Tab suffix.</small>
            </div>
          </FieldGrid>
        )}
      </Section>

      {/* ── 2. Android Intent / Broadcast ────────────────────────────── */}
      <Section>
        <SectionTitle>
          <Step>2</Step>
          <div>
            <strong><FaBroadcastTower size={12} style={{ marginRight: 6 }} />Android Intent / Broadcast Scanner</strong>
            <span>For rugged PDAs and POS terminals (Zebra DataWedge, Honeywell, Newland, Urovo, Sunmi, iMin).</span>
          </div>
        </SectionTitle>

        <Row>
          <RowText>
            <b>Enable Android Broadcast Intent listener</b>
            <span>Opt-in. Listens for vendor scanner broadcasts inside the CafeQR Android app.</span>
          </RowText>
          <Switch
            type="button"
            role="switch"
            aria-checked={Boolean(cfg.intentEnabled)}
            $on={Boolean(cfg.intentEnabled)}
            onClick={() => updateCfg({ intentEnabled: !cfg.intentEnabled })}
          >
            <i />
          </Switch>
        </Row>

        <Fade $dim={!cfg.intentEnabled}>
          <FieldGrid>
            <div className="input-group">
              <label className="group-lbl">Device preset</label>
              <NiceSelect
                options={INTENT_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
                value={cfg.intentPreset || 'ZEBRA'}
                onChange={handlePresetChange}
                disabled={!cfg.intentEnabled}
              />
            </div>
            <div className="input-group">
              <label className="group-lbl">Intent action</label>
              <input
                type="text"
                className="form-input mono wrap-text"
                value={cfg.intentAction || ''}
                placeholder="com.cafeqr.scanner.ACTION_SCAN"
                disabled={!cfg.intentEnabled}
                onChange={(e) => updateCfg({ intentAction: e.target.value })}
              />
            </div>
            <div className="input-group">
              <label className="group-lbl">Intent string extra key</label>
              <input
                type="text"
                className="form-input mono wrap-text"
                value={cfg.intentExtra || ''}
                placeholder="com.symbol.datawedge.data_string"
                disabled={!cfg.intentEnabled}
                onChange={(e) => updateCfg({ intentExtra: e.target.value })}
              />
            </div>
          </FieldGrid>

          <ActionRow style={{ marginTop: 14 }}>
            <ActionBtn type="button" onClick={toggleTestScanListener} disabled={!cfg.intentEnabled}>
              {testListening ? 'Stop Test Scan Listener' : 'Start Test Scan Listener'}
            </ActionBtn>
            {!isNativeAndroid() && (
              <small className="field-hint">Intent broadcasts fire on Android devices running the CafeQR APK.</small>
            )}
          </ActionRow>
          {intentStatus && <StatusNote>{intentStatus}</StatusNote>}
        </Fade>
      </Section>

      {/* ── 3. Android Bluetooth SPP Scanner ─────────────────────────── */}
      <Section>
        <SectionTitle>
          <Step>3</Step>
          <div>
            <strong><FaBluetooth size={12} style={{ marginRight: 6 }} />Android Bluetooth SPP Scanner</strong>
            <span>Dedicated RFCOMM SPP reader thread isolated from printer sockets.</span>
          </div>
        </SectionTitle>

        <Row>
          <RowText>
            <b>Enable Bluetooth SPP scanner</b>
            <span>Opt-in. Connects to a paired Classic Bluetooth SPP barcode scanner on Android.</span>
          </RowText>
          <Switch
            type="button"
            role="switch"
            aria-checked={Boolean(cfg.btSppEnabled)}
            $on={Boolean(cfg.btSppEnabled)}
            onClick={() => updateCfg({ btSppEnabled: !cfg.btSppEnabled })}
          >
            <i />
          </Switch>
        </Row>

        <Fade $dim={!cfg.btSppEnabled}>
          <FieldGrid>
            <div className="input-group">
              <label className="group-lbl">Scanner Bluetooth MAC</label>
              <input
                type="text"
                className="form-input mono wrap-text"
                value={cfg.btSppAddress || ''}
                placeholder="00:11:22:33:44:55"
                disabled={!cfg.btSppEnabled}
                onChange={(e) => updateCfg({ btSppAddress: e.target.value.trim() })}
              />
              {cfg.btSppName && <small className="field-hint wrap-text">Paired: {cfg.btSppName}</small>}
            </div>
          </FieldGrid>

          <ActionRow style={{ marginTop: 14 }}>
            <ActionBtn type="button" onClick={pickAndConnectBtScanner} disabled={!cfg.btSppEnabled}>
              <FaBluetooth size={13} /> Pick &amp; Connect BT Scanner
            </ActionBtn>
            <SecondaryBtn type="button" onClick={disconnectBtScanner} disabled={!cfg.btSppEnabled}>
              Disconnect
            </SecondaryBtn>
          </ActionRow>
          {btStatus && <StatusNote>{btStatus}</StatusNote>}
        </Fade>
      </Section>

      {/* ── 4. Desktop Web Serial Scanner ────────────────────────────── */}
      <Section $last>
        <SectionTitle>
          <Step>4</Step>
          <div>
            <strong><FaUsb size={12} style={{ marginRight: 6 }} />Desktop Web Serial Scanner (Chrome / Edge)</strong>
            <span>Connect USB COM / RS-232 barcode scanners directly in desktop Chrome or Edge.</span>
          </div>
        </SectionTitle>

        <Row>
          <RowText>
            <b>Enable Web Serial scanner</b>
            <span>{serialSupported ? 'Web Serial API is supported in this browser.' : 'Web Serial is unavailable in this browser/WebView.'}</span>
          </RowText>
          <Switch
            type="button"
            role="switch"
            aria-checked={Boolean(cfg.webSerialEnabled)}
            $on={Boolean(cfg.webSerialEnabled)}
            onClick={() => updateCfg({ webSerialEnabled: !cfg.webSerialEnabled })}
          >
            <i />
          </Switch>
        </Row>

        <Fade $dim={!cfg.webSerialEnabled}>
          <FieldGrid>
            <div className="input-group">
              <label className="group-lbl">Baud rate</label>
              <input
                type="number"
                className="form-input"
                value={cfg.webSerialBaudRate || 9600}
                disabled={!cfg.webSerialEnabled}
                onChange={(e) => updateCfg({ webSerialBaudRate: Number(e.target.value) || 9600 })}
              />
            </div>
          </FieldGrid>

          <ActionRow style={{ marginTop: 14 }}>
            <ActionBtn
              type="button"
              onClick={handleConnectSerial}
              disabled={!cfg.webSerialEnabled || !serialSupported}
            >
              <FaPlug size={12} /> Connect USB Serial Scanner
            </ActionBtn>
            <SecondaryBtn
              type="button"
              onClick={handleDisconnectSerial}
              disabled={!serialConnected && !cfg.webSerialEnabled}
            >
              Disconnect
            </SecondaryBtn>
          </ActionRow>
          {serialStatus && <StatusNote>{serialStatus}</StatusNote>}
        </Fade>

        {lastScan && (
          <ScanLogBox>
            <strong>Last hardware scan ({lastScan.source} · {lastScan.time})</strong>
            <div className="scan-code">{lastScan.code}</div>
            {(lastScan.symbology || lastScan.action) && (
              <small className="wrap-text">
                {lastScan.symbology ? `Symbology: ${lastScan.symbology} ` : ''}
                {lastScan.action ? `Action: ${lastScan.action}` : ''}
              </small>
            )}
          </ScanLogBox>
        )}
      </Section>
    </Card>
  );
}

// ── Styles (WebView 83+ & Responsive safe) ─────────────────────────────────

const Card = styled.div`
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  margin-top: 20px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-top: 3px solid #f97316;
  border-radius: 16px;
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
  overflow: hidden;

  *, *::before, *::after {
    box-sizing: border-box;
  }
`;

const CardHead = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 18px 20px 14px;
  .head-text { flex: 1; min-width: 0; }
  .title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap; }
  h3 { margin: 0; font-size: 17px; font-weight: 800; color: #0f172a; }
  p { margin: 3px 0 0; font-size: 12.5px; color: #64748b; line-height: 1.45; }
  @media (max-width: 480px) { padding: 16px 14px 12px; }
`;

const HeadIcon = styled.div`
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: #fff7ed;
  color: #ea580c;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
`;

const StatusPill = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  color: ${({ $on }) => ($on ? '#15803d' : '#b45309')};
  background: ${({ $on }) => ($on ? '#f0fdf4' : '#fffbeb')};
  border: 1px solid ${({ $on }) => ($on ? '#bbf7d0' : '#fde68a')};
  i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
`;

const Banner = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 20px 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  font-size: 13px;
  svg { flex-shrink: 0; }
  @media (max-width: 480px) { margin: 0 14px 10px; }
`;

const Section = styled.div`
  width: 100%;
  min-width: 0;
  padding: 16px 20px ${({ $last }) => ($last ? '20px' : '16px')};
  border-top: 1px solid #f1f5f9;
  @media (max-width: 480px) { padding-left: 14px; padding-right: 14px; }
`;

const SectionTitle = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 12px;
  min-width: 0;
  > div { flex: 1; min-width: 0; }
  strong { display: flex; align-items: center; flex-wrap: wrap; font-size: 14.5px; color: #0f172a; font-weight: 800; }
  span { display: block; font-size: 12px; color: #64748b; margin-top: 2px; line-height: 1.4; }
`;

const Step = styled.span`
  && {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    margin: 0;
    background: #0f172a;
    color: #ffffff;
    font-size: 12px;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
`;

const SavedTag = styled.span`
  && {
    margin: 0 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    font-weight: 700;
    color: #15803d;
    white-space: nowrap;
    opacity: ${({ $show }) => ($show ? 1 : 0)};
    transition: opacity 0.25s ease;
  }
`;

const Row = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 14px;
  border-radius: 12px;
  background: #f8fafc;
  border: 1px solid #f1f5f9;
  min-width: 0;
`;

const RowText = styled.div`
  flex: 1;
  min-width: 0;
  b { display: block; font-size: 14px; color: #0f172a; }
  span { display: block; font-size: 12px; color: #64748b; margin-top: 2px; line-height: 1.4; }
`;

const Switch = styled.button`
  position: relative;
  width: 46px;
  min-width: 46px;
  min-height: 44px;
  padding: 9px 0;
  border: none;
  background: transparent;
  cursor: pointer;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  &::before {
    content: '';
    display: block;
    width: 46px;
    height: 26px;
    border-radius: 999px;
    background: ${({ $on }) => ($on ? '#f97316' : '#cbd5e1')};
    transition: background 0.15s ease;
  }
  i {
    position: absolute;
    top: 12px;
    left: ${({ $on }) => ($on ? '23px' : '3px')};
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #ffffff;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.25);
    transition: left 0.15s ease;
  }
`;

const Fade = styled.div`
  opacity: ${({ $dim }) => ($dim ? 0.45 : 1)};
  pointer-events: ${({ $dim }) => ($dim ? 'none' : 'auto')};
  transition: opacity 0.15s ease;
  min-width: 0;
`;

const FieldGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 14px;
  margin-top: 14px;
  width: 100%;
  min-width: 0;

  .input-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    width: 100%;
  }
  .group-lbl {
    font-size: 13px;
    font-weight: 700;
    color: #334155;
  }
  .form-input {
    width: 100%;
    min-width: 0;
    min-height: 44px;
    padding: 10px 12px;
    border: 1.5px solid #e2e8f0;
    border-radius: 10px;
    font-size: 14px;
    color: #0f172a;
    background: #fafbfc;
    box-sizing: border-box;
  }
  .form-input:focus {
    outline: none;
    border-color: #f97316;
    background: #ffffff;
  }
  .mono {
    font-family: monospace;
    font-size: 13px;
  }
  .wrap-text {
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .field-hint {
    font-size: 11.5px;
    color: #64748b;
    line-height: 1.35;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .nice-select-trigger {
    min-height: 44px;
  }

  @media (max-width: 520px) {
    grid-template-columns: 1fr;
  }
`;

const AdvancedToggle = styled.button`
  margin-top: 12px;
  padding: 6px 0;
  min-height: 44px;
  border: none;
  background: none;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 700;
  color: #64748b;
  svg {
    transition: transform 0.15s ease;
    transform: rotate(${({ $open }) => ($open ? '180deg' : '0deg')});
  }
  &:hover {
    color: #ea580c;
  }
`;

const ActionRow = styled.div`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  width: 100%;
  min-width: 0;

  > * {
    margin: 4px;
  }
  .field-hint {
    font-size: 12px;
    color: #64748b;
  }

  @media (max-width: 480px) {
    > button {
      width: 100%;
      margin: 4px 0;
    }
  }
`;

const ActionBtn = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 18px;
  border-radius: 10px;
  border: none;
  cursor: pointer;
  font-size: 13.5px;
  font-weight: 800;
  color: #ffffff;
  background: #f97316;
  background: linear-gradient(135deg, #f97316, #ea580c);
  &:disabled {
    background: #e2e8f0;
    color: #94a3b8;
    cursor: not-allowed;
  }
`;

const SecondaryBtn = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 16px;
  border-radius: 10px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #334155;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

const StatusNote = styled.div`
  margin-top: 8px;
  padding: 9px 12px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  color: #334155;
  font-size: 12.5px;
  font-weight: 600;
  overflow-wrap: anywhere;
  word-break: break-word;
`;

const ScanLogBox = styled.div`
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: 10px;
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  color: #166534;
  strong {
    display: block;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .scan-code {
    margin-top: 4px;
    font-family: monospace;
    font-size: 15px;
    font-weight: 800;
    color: #0f172a;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  small {
    display: block;
    margin-top: 4px;
    font-size: 12px;
    color: #475569;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
`;
