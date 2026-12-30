const mockDevicePrinter = {
  ensurePermissions: jest.fn(async () => ({ granted: true })),
  printTcpRaw: jest.fn(async () => ({ via: 'tcp' })),
  printRaw: jest.fn(async () => ({ via: 'bt-or-usb' })),
  printUsbPinned: jest.fn(async () => ({ via: 'usb-pinned' })),
  printViaTransport: jest.fn(async () => ({ via: 'transport' })),
  pickPrinter: jest.fn(async () => ({})),
  pairDevice: jest.fn(async () => ({})),
};

jest.mock('../printServiceClient', () => ({
  isNativePrintServicePaired: jest.fn(() => false),
  submitNativePrintJob: jest.fn(),
}));

jest.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: jest.fn(() => true),
    getPlatform: jest.fn(() => 'android'),
    Plugins: {
      get DevicePrinter() {
        return mockDevicePrinter;
      },
    },
  },
}));

import {
  printUniversal,
  isNewNonNetworkAndroidProfile,
  isAndroidCapableProfile,
  extractProfilePrintTargets,
} from '../printGateway';

describe('printGateway Android routing', () => {
  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        DevicePrinter: mockDevicePrinter,
      },
    };
  });

  afterEach(() => {
    delete window.Capacitor;
  });

  test('legacy NETWORK profile routes to DevicePrinter.printTcpRaw', async () => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      { id: 'net-1', connectionType: 'NETWORK', host: '192.168.1.50', port: 9100, documents: ['BILL'] },
    ]));
    localStorage.setItem('PRINT_DEFAULTS', JSON.stringify({ billProfileIds: ['net-1'] }));

    const res = await printUniversal({ text: 'Receipt', jobKind: 'bill' });
    expect(res).toEqual({ via: 'android-pos' });
    expect(mockDevicePrinter.printTcpRaw).toHaveBeenCalledTimes(1);
    expect(mockDevicePrinter.printTcpRaw).toHaveBeenCalledWith(
      expect.objectContaining({ host: '192.168.1.50', port: 9100, base64: expect.any(String) })
    );
    expect(mockDevicePrinter.printRaw).not.toHaveBeenCalled();
  });

  test('legacy BLUETOOTH profile routes to DevicePrinter.printRaw with address', async () => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      { id: 'bt-1', connectionType: 'BLUETOOTH', btAddress: 'AA:BB:CC:DD:EE:01', documents: ['BILL'] },
    ]));
    localStorage.setItem('PRINT_DEFAULTS', JSON.stringify({ billProfileIds: ['bt-1'] }));

    const res = await printUniversal({ text: 'Receipt', jobKind: 'bill' });
    expect(res).toEqual({ via: 'android-pos' });
    expect(mockDevicePrinter.printRaw).toHaveBeenCalledTimes(1);
    expect(mockDevicePrinter.printRaw).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'AA:BB:CC:DD:EE:01', base64: expect.any(String) })
    );
  });

  test('unpinned fallback with no profiles invokes DevicePrinter.printRaw with undefined address', async () => {
    const res = await printUniversal({ text: 'Fallback receipt', jobKind: 'bill' });
    expect(res).toEqual({ via: 'android-pos' });
    expect(mockDevicePrinter.printRaw).toHaveBeenCalledTimes(1);
    expect(mockDevicePrinter.printRaw).toHaveBeenCalledWith(
      expect.objectContaining({ address: undefined, nameContains: 'pos', base64: expect.any(String) })
    );
  });

  test('ANDROID_USB profile routes to DevicePrinter.printUsbPinned with vendorId, productId, serialNumber', async () => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      {
        id: 'usb-1',
        connectionType: 'ANDROID_USB',
        usbVendorId: 1155,
        usbProductId: 22304,
        usbSerialNumber: 'SN-USB-001',
        documents: ['BILL'],
      },
    ]));
    localStorage.setItem('PRINT_DEFAULTS', JSON.stringify({ billProfileIds: ['usb-1'] }));

    const res = await printUniversal({ text: 'USB receipt', jobKind: 'bill' });
    expect(res).toEqual({ via: 'android-pos' });
    expect(mockDevicePrinter.printUsbPinned).toHaveBeenCalledTimes(1);
    expect(mockDevicePrinter.printUsbPinned).toHaveBeenCalledWith(
      expect.objectContaining({
        vendorId: 1155,
        productId: 22304,
        serialNumber: 'SN-USB-001',
        base64: expect.any(String),
      })
    );
    expect(mockDevicePrinter.printRaw).not.toHaveBeenCalled();
  });

  test('opts.rawPayload + ANDROID_USB throws on printUsbPinned failure', async () => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      {
        id: 'usb-drawer',
        connectionType: 'ANDROID_USB',
        usbVendorId: 1208,
        usbProductId: 514,
        usbSerialNumber: 'DRAWER-1',
        documents: ['BILL'],
      },
    ]));
    localStorage.setItem('PRINT_DEFAULTS', JSON.stringify({ billProfileIds: ['usb-drawer'] }));
    mockDevicePrinter.printUsbPinned.mockRejectedValueOnce(new Error('USB_PERMISSION_DENIED'));

    await expect(
      printUniversal({
        text: '',
        jobKind: 'bill',
        rawPayload: new Uint8Array([0x1b, 0x70, 0x00, 25, 250]),
        priority: 'immediate',
        allowSystemDialog: false,
      })
    ).rejects.toThrow(/PRINTER_USB_FAILED.*USB_PERMISSION_DENIED/);
  });

  test.each([
    ['USB_SERIAL', { usbVendorId: 6790, usbProductId: 29987, baudRate: 9600 }],
    ['BLUETOOTH_BLE', { btAddress: '11:22:33:44:55:66', bleServiceUuid: '000018f0-0000-1000-8000-00805f9b34fb' }],
    ['SUNMI_INTERNAL', {}],
  ])('%s profile routes to DevicePrinter.printViaTransport', async (connectionType, extra) => {
    const profile = {
      id: `p-${connectionType}`,
      connectionType,
      documents: ['BILL'],
      ...extra,
    };
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([profile]));
    localStorage.setItem('PRINT_DEFAULTS', JSON.stringify({ billProfileIds: [profile.id] }));

    const res = await printUniversal({ text: `${connectionType} receipt`, jobKind: 'bill' });
    expect(res).toEqual({ via: 'android-pos' });
    expect(mockDevicePrinter.printViaTransport).toHaveBeenCalledTimes(1);
    expect(mockDevicePrinter.printViaTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionType,
        base64: expect.any(String),
        target: expect.objectContaining(profile),
      })
    );
  });

  test('mixed profile (NETWORK + ANDROID_USB) executes both targets without early-returning', async () => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      { id: 'net-1', connectionType: 'NETWORK', host: '192.168.1.90', port: 9100, documents: ['BILL'] },
      { id: 'usb-1', connectionType: 'ANDROID_USB', usbVendorId: 1155, usbProductId: 22304, usbSerialNumber: 'S1', documents: ['BILL'] },
    ]));
    localStorage.setItem('PRINT_DEFAULTS', JSON.stringify({ billProfileIds: ['net-1', 'usb-1'] }));

    const res = await printUniversal({ text: 'Mixed 1', jobKind: 'bill' });
    expect(res).toEqual({ via: 'android-pos' });
    expect(mockDevicePrinter.printTcpRaw).toHaveBeenCalledTimes(1);
    expect(mockDevicePrinter.printUsbPinned).toHaveBeenCalledTimes(1);
  });

  test('mixed profile (BLUETOOTH + USB_SERIAL) executes both targets without early-returning', async () => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      { id: 'bt-1', connectionType: 'BLUETOOTH', btAddress: 'AA:BB:CC:DD:EE:02', documents: ['KOT'] },
      { id: 'ser-1', connectionType: 'USB_SERIAL', usbVendorId: 6790, usbProductId: 29987, baudRate: 115200, documents: ['KOT'] },
    ]));
    localStorage.setItem('PRINT_DEFAULTS', JSON.stringify({ kotProfileIds: ['bt-1', 'ser-1'] }));

    const res = await printUniversal({ text: 'Mixed KOT', jobKind: 'kot' });
    expect(res).toEqual({ via: 'android-pos' });
    expect(mockDevicePrinter.printRaw).toHaveBeenCalledTimes(1);
    expect(mockDevicePrinter.printRaw).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'AA:BB:CC:DD:EE:02' })
    );
    expect(mockDevicePrinter.printViaTransport).toHaveBeenCalledTimes(1);
    expect(mockDevicePrinter.printViaTransport).toHaveBeenCalledWith(
      expect.objectContaining({ connectionType: 'USB_SERIAL' })
    );
  });

  test('profile helper classifiers handle legacy, Phase 4, and draft profiles accurately', () => {
    const btLegacy = { id: 'bt', connectionType: 'BLUETOOTH', btAddress: 'AA:BB:CC:DD:EE:01' };
    const btComLegacy = { id: 'btcom', connectionType: 'BLUETOOTH_COM', macAddress: 'AA:BB:CC:DD:EE:02' };
    const netLegacy = { id: 'net', connectionType: 'NETWORK', host: '192.168.1.10', port: 9100 };
    const winLegacy = { id: 'win', connectionType: 'WINDOWS_QUEUE', windowsPrinterName: 'POS-80' };
    const androidUsb = { id: 'usb', connectionType: 'ANDROID_USB', usbVendorId: 1155, usbProductId: 22304, usbSerialNumber: 'S1' };
    const usbSerial = { id: 'ser', connectionType: 'USB_SERIAL', usbVendorId: 1155, usbProductId: 22304, baudRate: 9600 };
    const ble = { id: 'ble', connectionType: 'BLUETOOTH_BLE', btAddress: '11:22:33:44:55:66' };
    const ipp = { id: 'ipp', connectionType: 'IPP', ippUrl: 'ipp://192.168.1.40:631/ipp/print' };
    const sunmi = { id: 'sun', connectionType: 'SUNMI_INTERNAL' };

    expect(isNewNonNetworkAndroidProfile(btLegacy)).toBe(false);
    expect(isNewNonNetworkAndroidProfile(netLegacy)).toBe(false);
    expect(isNewNonNetworkAndroidProfile(winLegacy)).toBe(false);
    expect(isNewNonNetworkAndroidProfile(androidUsb)).toBe(true);
    expect(isNewNonNetworkAndroidProfile(usbSerial)).toBe(true);
    expect(isNewNonNetworkAndroidProfile(ble)).toBe(true);
    expect(isNewNonNetworkAndroidProfile(ipp)).toBe(true);
    expect(isNewNonNetworkAndroidProfile(sunmi)).toBe(true);

    expect(isAndroidCapableProfile(btLegacy)).toBe(true);
    expect(isAndroidCapableProfile(btComLegacy)).toBe(true);
    expect(isAndroidCapableProfile(netLegacy)).toBe(true);
    expect(isAndroidCapableProfile(winLegacy)).toBe(false);
    expect(isAndroidCapableProfile(androidUsb)).toBe(true);
    expect(isAndroidCapableProfile(usbSerial)).toBe(true);
    expect(isAndroidCapableProfile({ ...usbSerial, enabled: false })).toBe(false);

    expect(extractProfilePrintTargets(netLegacy)).toEqual({ ip: '192.168.1.10', port: 9100 });
    expect(extractProfilePrintTargets(btLegacy)).toEqual({ btAddress: 'AA:BB:CC:DD:EE:01' });
    expect(extractProfilePrintTargets(androidUsb)).toEqual({
      usbTarget: { vendorId: 1155, productId: 22304, serialNumber: 'S1' },
    });
    expect(extractProfilePrintTargets(usbSerial)).toEqual({
      transportTarget: { connectionType: 'USB_SERIAL', target: expect.objectContaining(usbSerial) },
    });
    expect(extractProfilePrintTargets(winLegacy)).toEqual({});
    expect(extractProfilePrintTargets({ connectionType: 'ANDROID_USB' })).toEqual({});
    expect(extractProfilePrintTargets({ connectionType: 'USB_SERIAL', usbVendorId: 1155 })).toEqual({});
    expect(extractProfilePrintTargets({ connectionType: 'BLUETOOTH_BLE' })).toEqual({});
    expect(extractProfilePrintTargets({ connectionType: 'IPP' })).toEqual({});
  });
});
