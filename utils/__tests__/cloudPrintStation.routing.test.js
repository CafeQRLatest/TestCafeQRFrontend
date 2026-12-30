const mockPrintUniversal = jest.fn(async () => ({ via: 'android-pos' }));
const mockApiGet = jest.fn(async () => ({ data: { data: { restaurantName: 'Test Cafe' } } }));
const mockApiPost = jest.fn(async () => ({ data: { data: [] } }));
let mockIsNative = true;
let mockPlatform = 'android';

jest.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockIsNative,
    getPlatform: () => mockPlatform,
  },
}));

jest.mock('../api', () => ({
  __esModule: true,
  default: {
    get: (...args) => mockApiGet(...args),
    post: (...args) => mockApiPost(...args),
  },
}));

jest.mock('../networkState', () => ({
  isKnownOffline: jest.fn(() => false),
}));

jest.mock('../printServiceClient', () => ({
  isNativePrintServicePaired: jest.fn(() => false),
}));

jest.mock('../printTemplateSync', () => ({
  ensurePrintTemplatesSynced: jest.fn(async () => {}),
}));

jest.mock('../logoBitmap', () => ({
  bitmapToPngBase64: jest.fn(() => null),
  logoUrlToBitmapGrid: jest.fn(async () => null),
}));

jest.mock('../printUtils', () => ({
  buildKotText: jest.fn(() => 'KOT TEST'),
  buildReceiptText: jest.fn(() => 'BILL TEST'),
  applyLineCustomNames: jest.fn((order) => order),
}));

jest.mock('../printGateway', () => {
  const actual = jest.requireActual('../printGateway');
  return {
    ...actual,
    printUniversal: (...args) => mockPrintUniversal(...args),
  };
});

import {
  isAndroidPrintStationEnabled,
  hasActiveLocalPrinter,
  localPrintWillHandleKind,
  claimAndPrintCloudJobs,
} from '../cloudPrintStation';

describe('cloudPrintStation Android transport routing', () => {
  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
    mockIsNative = true;
    mockPlatform = 'android';
  });

  test.each([
    ['ANDROID_USB', { usbVendorId: 1155, usbProductId: 22304, usbSerialNumber: '000000000004' }],
    ['USB_SERIAL', { usbVendorId: 1155, usbProductId: 22304, baudRate: 9600 }],
    ['BLUETOOTH_BLE', { btAddress: 'AA:BB:CC:DD:EE:11' }],
    ['SUNMI_INTERNAL', {}],
    ['IMIN_INTERNAL', {}],
    ['IPP', { host: '192.168.1.40', ippUrl: 'ipp://192.168.1.40:631/ipp/print' }],
    ['BLUETOOTH', { btAddress: 'AA:BB:CC:DD:EE:01' }],
    ['NETWORK', { host: '192.168.1.50', port: 9100 }],
  ])('%s profile enables Android print station and local KOT/BILL handling', (connectionType, extra) => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      { id: `p-${connectionType}`, connectionType, documents: ['KOT', 'BILL'], enabled: true, ...extra },
    ]));

    expect(isAndroidPrintStationEnabled()).toBe(true);
    expect(hasActiveLocalPrinter('kot')).toBe(true);
    expect(hasActiveLocalPrinter('bill')).toBe(true);
    expect(localPrintWillHandleKind('kot')).toBe(true);
    expect(localPrintWillHandleKind('bill')).toBe(true);
    expect(localPrintWillHandleKind('invoice')).toBe(true);
  });

  test('respects enabled: false and document kind filtering', () => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      { id: 'disabled-usb', connectionType: 'USB_SERIAL', usbVendorId: 1155, usbProductId: 22304, enabled: false, documents: ['KOT', 'BILL'] },
      { id: 'kot-only', connectionType: 'ANDROID_USB', usbVendorId: 1155, usbProductId: 22304, enabled: true, documents: ['KOT'] },
    ]));

    expect(hasActiveLocalPrinter('kot')).toBe(true);
    expect(localPrintWillHandleKind('kot')).toBe(true);
    expect(hasActiveLocalPrinter('bill')).toBe(false);
    expect(localPrintWillHandleKind('bill')).toBe(false);
    expect(localPrintWillHandleKind('invoice')).toBe(false);
  });

  test.each([
    ['ANDROID_USB without VID/PID', { connectionType: 'ANDROID_USB' }],
    ['USB_SERIAL missing productId', { connectionType: 'USB_SERIAL', usbVendorId: 1155 }],
    ['BLUETOOTH_BLE missing MAC', { connectionType: 'BLUETOOTH_BLE' }],
    ['IPP missing host and URL', { connectionType: 'IPP' }],
    ['NETWORK missing host', { connectionType: 'NETWORK', port: 9100 }],
    ['BLUETOOTH missing btAddress', { connectionType: 'BLUETOOTH' }],
  ])('incomplete draft profile (%s) does not enable local Android handling', (_label, draft) => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      { id: 'draft-1', documents: ['KOT', 'BILL'], enabled: true, ...draft },
    ]));

    expect(isAndroidPrintStationEnabled()).toBe(false);
    expect(hasActiveLocalPrinter('kot')).toBe(false);
    expect(hasActiveLocalPrinter('bill')).toBe(false);
    expect(localPrintWillHandleKind('kot')).toBe(false);
    expect(localPrintWillHandleKind('bill')).toBe(false);
  });

  test('claimAndPrintCloudJobs dispatches usbTargets for ANDROID_USB profileId', async () => {
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([
      {
        id: 'usb-1',
        connectionType: 'ANDROID_USB',
        usbVendorId: 1155,
        usbProductId: 22304,
        usbSerialNumber: '000000000004',
        documents: ['KOT', 'BILL'],
        enabled: true,
      },
    ]));
    mockApiPost.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: 'job-usb-1',
            jobKind: 'bill',
            printerProfileId: 'usb-1',
            payload: { order: { id: 'ord-101' } },
          },
        ],
      },
    });

    const completed = await claimAndPrintCloudJobs(1);
    expect(completed).toHaveLength(1);
    expect(completed[0].status).toBe('PRINTED');
    expect(mockPrintUniversal).toHaveBeenCalledTimes(1);
    expect(mockPrintUniversal).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 'job-usb-1',
        jobKind: 'bill',
        ip: undefined,
        btAddresses: undefined,
        usbTargets: [{ vendorId: 1155, productId: 22304, serialNumber: '000000000004' }],
        transportTargets: undefined,
      })
    );
  });

  test('claimAndPrintCloudJobs dispatches transportTargets for USB_SERIAL profileId', async () => {
    const profile = {
      id: 'ser-1',
      connectionType: 'USB_SERIAL',
      usbVendorId: 1155,
      usbProductId: 22304,
      baudRate: 9600,
      documents: ['KOT', 'BILL'],
      enabled: true,
    };
    localStorage.setItem('PRINT_PROFILES', JSON.stringify([profile]));
    mockApiPost.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: 'job-ser-1',
            jobKind: 'kot',
            printerProfileId: 'ser-1',
            payload: { order: { id: 'ord-102' } },
          },
        ],
      },
    });

    const completed = await claimAndPrintCloudJobs(1);
    expect(completed).toHaveLength(1);
    expect(completed[0].status).toBe('PRINTED');
    expect(mockPrintUniversal).toHaveBeenCalledTimes(1);
    expect(mockPrintUniversal).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 'job-ser-1',
        jobKind: 'kot',
        ip: undefined,
        btAddresses: undefined,
        usbTargets: undefined,
        transportTargets: [{ connectionType: 'USB_SERIAL', target: expect.objectContaining(profile) }],
      })
    );
  });
});
