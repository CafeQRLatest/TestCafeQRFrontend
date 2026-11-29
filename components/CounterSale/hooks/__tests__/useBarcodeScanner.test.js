import { renderHook, act } from '@testing-library/react';
import useBarcodeScanner from '../useBarcodeScanner';

jest.mock('../../services/counterSaleApi', () => ({ fetchProductDetails: jest.fn() }));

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
