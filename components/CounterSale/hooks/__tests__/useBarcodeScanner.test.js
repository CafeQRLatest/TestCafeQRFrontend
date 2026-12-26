import { renderHook, act } from '@testing-library/react';
import useBarcodeScanner from '../useBarcodeScanner';
import { subscribeSerialScans, resumeAuthorizedSerialScanner } from '../../../../utils/serialScanner';

jest.mock('../../services/counterSaleApi', () => ({ fetchProductDetails: jest.fn() }));

const serialSubscribers = new Set();
jest.mock('../../../../utils/serialScanner', () => ({
  subscribeSerialScans: jest.fn((cb) => {
    serialSubscribers.add(cb);
    return () => serialSubscribers.delete(cb);
  }),
  resumeAuthorizedSerialScanner: jest.fn(async () => null),
}));

function mockBarcodeApi(product) {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: product }) });
}

describe('useBarcodeScanner server fallback', () => {
  afterEach(() => { delete global.fetch; });

  function setup(channel) {
    const addToCart = jest.fn();
    const onUnknownBarcode = jest.fn();
    const notify = jest.fn();
    const { result } = renderHook(() =>
      useBarcodeScanner({ products: [], addToCart, notify, onUnknownBarcode, channel, isEnabled: false })
    );
    return { result, addToCart, onUnknownBarcode };
  }

  test('a product hidden on the current channel is treated as not found', async () => {
    mockBarcodeApi({ id: 'p1', name: 'Wine', hiddenChannels: ['TABLE'] });
    const { result, addToCart, onUnknownBarcode } = setup('TABLE');
    await act(async () => { await result.current.processBarcode('12345'); });
    expect(addToCart).not.toHaveBeenCalled();
    expect(onUnknownBarcode).toHaveBeenCalledWith('12345');
  });

  test('a product visible on the current channel is added', async () => {
    mockBarcodeApi({ id: 'p1', name: 'Wine', hiddenChannels: ['DELIVERY'] });
    const { result, addToCart, onUnknownBarcode } = setup('TABLE');
    await act(async () => { await result.current.processBarcode('12345'); });
    expect(addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
    expect(onUnknownBarcode).not.toHaveBeenCalled();
  });
});

describe('useBarcodeScanner hardware & config modes', () => {
  const sampleProducts = [
    { id: 'p1', name: 'Latte', barcode: '12345' },
    { id: 'p2', name: 'Espresso', barcode: '998877' },
  ];

  function setupScanner(overrides = {}) {
    const addToCart = jest.fn();
    const onUnknownBarcode = jest.fn();
    const notify = jest.fn();
    const setSearch = jest.fn();
    const props = {
      products: sampleProducts,
      addToCart,
      notify,
      setSearch,
      onUnknownBarcode,
      isEnabled: true,
      ...overrides,
    };
    const hook = renderHook((p) => useBarcodeScanner(p), { initialProps: props });
    return { ...hook, addToCart, onUnknownBarcode, notify, setSearch, props };
  }

  function dispatchKeys(keys, { intervalMs = 15, target = window } = {}) {
    for (let i = 0; i < keys.length; i += 1) {
      if (i > 0 && intervalMs > 0) {
        jest.advanceTimersByTime(intervalMs);
      }
      const ev = new KeyboardEvent('keydown', { key: keys[i], bubbles: true, cancelable: true });
      target.dispatchEvent(ev);
    }
  }

  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
    serialSubscribers.clear();
    delete window.Capacitor;
  });

  afterEach(() => {
    jest.useRealTimers();
    delete window.Capacitor;
    delete global.fetch;
  });

  test('default HID behavior (Enter, < 80ms, minLength 3, search-input-only) when SCANNER_CONFIG_V1 is absent', async () => {
    jest.useFakeTimers();
    const { addToCart } = setupScanner();

    // Fast < 80ms + Enter succeeds
    await act(async () => {
      dispatchKeys(['1', '2', '3', '4', '5', 'Enter'], { intervalMs: 20 });
    });
    expect(addToCart).toHaveBeenCalledTimes(1);
    expect(addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));

    // Too short (< 3 chars) is ignored
    await act(async () => {
      jest.advanceTimersByTime(300);
      dispatchKeys(['1', '2', 'Enter'], { intervalMs: 15 });
    });
    expect(addToCart).toHaveBeenCalledTimes(1);

    // Slow typing (>= 80ms) outside search input is ignored
    await act(async () => {
      jest.advanceTimersByTime(300);
      dispatchKeys(['1', '2', '3', '4', '5', 'Enter'], { intervalMs: 95 });
    });
    expect(addToCart).toHaveBeenCalledTimes(1);

    // Non-search input is ignored when allowInInputs is false
    const regularInput = document.createElement('input');
    regularInput.placeholder = 'Customer phone';
    document.body.appendChild(regularInput);
    await act(async () => {
      jest.advanceTimersByTime(300);
      dispatchKeys(['1', '2', '3', '4', '5', 'Enter'], { intervalMs: 15, target: regularInput });
    });
    expect(addToCart).toHaveBeenCalledTimes(1);
    document.body.removeChild(regularInput);

    // Search input accepts scan
    const searchInput = document.createElement('input');
    searchInput.placeholder = 'Search items...';
    document.body.appendChild(searchInput);
    await act(async () => {
      jest.advanceTimersByTime(300);
      dispatchKeys(['1', '2', '3', '4', '5', 'Enter'], { intervalMs: 15, target: searchInput });
    });
    expect(addToCart).toHaveBeenCalledTimes(2);
    document.body.removeChild(searchInput);
  });

  test('supports Tab terminator when configured', async () => {
    jest.useFakeTimers();
    localStorage.setItem('SCANNER_CONFIG_V1', JSON.stringify({ terminators: ['Tab'] }));
    const { addToCart } = setupScanner();

    await act(async () => {
      dispatchKeys(['1', '2', '3', '4', '5', 'Enter'], { intervalMs: 15 });
    });
    expect(addToCart).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(300);
      dispatchKeys(['9', '9', '8', '8', '7', '7', 'Tab'], { intervalMs: 15 });
    });
    expect(addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2' }));
  });

  test('supports slow BT interval (maxIntervalMs: 150) and prefix/suffix stripping', async () => {
    jest.useFakeTimers();
    localStorage.setItem('SCANNER_CONFIG_V1', JSON.stringify({
      maxIntervalMs: 150,
      prefix: '>>',
      suffix: '<<',
    }));
    const { addToCart } = setupScanner();

    await act(async () => {
      dispatchKeys(['>', '>', '1', '2', '3', '4', '5', '<', '<', 'Enter'], { intervalMs: 110 });
    });
    expect(addToCart).toHaveBeenCalledTimes(1);
    expect(addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
  });

  test('supports idleFlushMs > 0 mode without terminator key', async () => {
    jest.useFakeTimers();
    localStorage.setItem('SCANNER_CONFIG_V1', JSON.stringify({
      terminators: ['IDLE'],
      idleFlushMs: 60,
    }));
    const { addToCart } = setupScanner();

    await act(async () => {
      dispatchKeys(['9', '9', '8', '8', '7', '7'], { intervalMs: 15 });
      jest.advanceTimersByTime(70);
    });
    expect(addToCart).toHaveBeenCalledTimes(1);
    expect(addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2' }));
  });

  test('DeviceScanner hardwareScan event dispatches and isEnabled toggles do not thrash BT SPP socket', async () => {
    const listeners = {};
    const removeFn = jest.fn();
    const mockDeviceScanner = {
      addListener: jest.fn((eventName, cb) => {
        listeners[eventName] = cb;
        return { remove: removeFn };
      }),
      startIntentListener: jest.fn(async () => ({})),
      stopIntentListener: jest.fn(async () => ({})),
      connectBtScanner: jest.fn(async () => ({})),
      disconnectBtScanner: jest.fn(async () => ({})),
    };

    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: { DeviceScanner: mockDeviceScanner },
    };

    localStorage.setItem('SCANNER_CONFIG_V1', JSON.stringify({
      intentEnabled: true,
      intentPreset: 'ZEBRA',
      btSppEnabled: true,
      btSppAddress: 'AA:BB:CC:DD:EE:FF',
      prefix: 'STX',
    }));

    const { rerender, unmount, addToCart, props } = setupScanner({ isEnabled: true });

    expect(mockDeviceScanner.startIntentListener).toHaveBeenCalledTimes(1);
    expect(mockDeviceScanner.connectBtScanner).toHaveBeenCalledTimes(1);
    expect(mockDeviceScanner.connectBtScanner).toHaveBeenCalledWith({ address: 'AA:BB:CC:DD:EE:FF' });
    expect(typeof listeners.hardwareScan).toBe('function');

    await act(async () => {
      listeners.hardwareScan({ code: 'STX998877' });
    });
    expect(addToCart).toHaveBeenCalledTimes(1);
    expect(addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2' }));

    // Toggle modal (isEnabled false -> true): must NOT disconnect/reconnect BT SPP or Intent
    rerender({ ...props, isEnabled: false });
    expect(mockDeviceScanner.disconnectBtScanner).not.toHaveBeenCalled();
    expect(mockDeviceScanner.stopIntentListener).not.toHaveBeenCalled();

    await act(async () => {
      listeners.hardwareScan({ code: '12345' });
    });
    expect(addToCart).toHaveBeenCalledTimes(1); // ignored while disabled

    rerender({ ...props, isEnabled: true });
    expect(mockDeviceScanner.connectBtScanner).toHaveBeenCalledTimes(1);

    await act(async () => {
      listeners.hardwareScan({ code: '12345' });
    });
    expect(addToCart).toHaveBeenCalledTimes(2);
    expect(addToCart).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'p1' }));

    unmount();
    expect(removeFn).toHaveBeenCalledTimes(1);
    expect(mockDeviceScanner.stopIntentListener).toHaveBeenCalledTimes(1);
    expect(mockDeviceScanner.disconnectBtScanner).toHaveBeenCalledTimes(1);
  });

  test('subscribes to serialScanner and resumes authorized port when webSerialEnabled is true', async () => {
    localStorage.setItem('SCANNER_CONFIG_V1', JSON.stringify({
      webSerialEnabled: true,
      webSerialBaudRate: 115200,
      suffix: '\r',
    }));

    const { addToCart, unmount } = setupScanner({ isEnabled: true });

    expect(subscribeSerialScans).toHaveBeenCalledTimes(1);
    expect(resumeAuthorizedSerialScanner).toHaveBeenCalledWith({ baudRate: 115200 });
    expect(serialSubscribers.size).toBe(1);

    await act(async () => {
      serialSubscribers.forEach((cb) => cb('998877'));
    });
    expect(addToCart).toHaveBeenCalledTimes(1);
    expect(addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2' }));

    unmount();
    expect(serialSubscribers.size).toBe(0);
  });
});
