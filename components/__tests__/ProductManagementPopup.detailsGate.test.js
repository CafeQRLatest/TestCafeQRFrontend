import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import ProductManagementPopup from '../ProductManagementPopup';
import api from '../../utils/api';

jest.mock('../../utils/api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn() },
}));
jest.mock('../../hooks/useCurrencySymbol', () => ({ useCurrencySymbol: () => '$' }));
const mockNotify = jest.fn();
jest.mock('../../context/NotificationContext', () => ({ useNotification: () => ({ notify: mockNotify }) }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ userRole: 'SUPER_ADMIN', posType: 'RESTAURANT' }) }));
jest.mock('../../utils/barcodeLabelPrint', () => ({ printBarcodeLabel: jest.fn() }));

const CATEGORY = { id: 'cat1', name: 'Food', isActive: true };
const UOM = { id: 'uom1', name: 'Each', isActive: true };
const COMMON = {
  categories: [CATEGORY],
  uoms: [UOM],
  variantGroups: [{ id: 'g1', name: 'Size', options: [] }],
  pricelists: [{ id: 'pl1', name: 'Default' }],
  products: [{ id: 'x', name: 'X' }],
  config: { barcodeScannerEnabled: false, qrOrderingEnabled: true, tableManagementEnabled: true },
  onClose: () => {},
};
// A POS grid item: summary fields only, no hiddenChannels.
const GRID_ITEM = { id: 'p1', name: 'Burger', price: 10, categoryId: 'cat1', categoryName: 'Food', orgId: 'org1' };
const DETAIL = { ...GRID_ITEM, category: CATEGORY, uom: UOM, hiddenChannels: ['TABLE'], isDeliveryVisible: true };

let detailCalls;
function mockApi(detailResponder) {
  detailCalls = [];
  api.get.mockImplementation((url) => {
    if (url === '/api/v1/products/p1') {
      detailCalls.push(url);
      return detailResponder(detailCalls.length);
    }
    return Promise.resolve({ data: { success: true, data: [] } });
  });
  api.put.mockResolvedValue({ data: { success: true, data: DETAIL } });
  api.post.mockResolvedValue({ data: { success: true, data: DETAIL } });
}

const saveButton = (label) => screen.getByRole('button', { name: label });

describe('ProductManagementPopup save waits for product details', () => {
  beforeEach(() => jest.clearAllMocks());

  test('existing product: Save is disabled and cannot submit while details load', async () => {
    mockApi(() => new Promise(() => {}));
    render(<ProductManagementPopup {...COMMON} product={GRID_ITEM} />);
    const btn = screen.getByRole('button', { name: /loading details/i });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    await act(async () => {});
    expect(api.put).not.toHaveBeenCalled();
  });

  test('existing product: a failed detail load blocks Save and offers a retry', async () => {
    mockApi((n) => (n === 1
      ? Promise.reject(new Error('network'))
      : Promise.resolve({ data: { success: true, data: DETAIL } })));
    render(<ProductManagementPopup {...COMMON} product={GRID_ITEM} />);
    await waitFor(() => expect(saveButton('Update Product')).toBeDisabled());
    expect(mockNotify).toHaveBeenCalledWith('error', expect.stringMatching(/product details/i));
    fireEvent.click(saveButton('Update Product'));
    await act(async () => {});
    expect(api.put).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    await waitFor(() => expect(saveButton('Update Product')).not.toBeDisabled());
    expect(detailCalls).toHaveLength(2);
  });

  test('existing product: once details load, Save sends the stored hidden channels', async () => {
    mockApi(() => Promise.resolve({ data: { success: true, data: DETAIL } }));
    render(<ProductManagementPopup {...COMMON} product={GRID_ITEM} />);
    await waitFor(() => expect(saveButton('Update Product')).not.toBeDisabled());
    fireEvent.click(saveButton('Update Product'));
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    expect(api.put.mock.calls[0][1].hiddenChannels).toEqual(['TABLE']);
  });

  test('hidden TAKEAWAY in loaded details is dropped and never saved', async () => {
    const withTakeaway = { ...DETAIL, hiddenChannels: ['TAKEAWAY', 'TABLE'] };
    mockApi(() => Promise.resolve({ data: { success: true, data: withTakeaway } }));
    render(<ProductManagementPopup {...COMMON} product={GRID_ITEM} />);
    await waitFor(() => expect(saveButton('Update Product')).not.toBeDisabled());
    fireEvent.click(saveButton('Update Product'));
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    expect(api.put.mock.calls[0][1].hiddenChannels).toEqual(['TABLE']);
  });

  test('Available-on selector is hidden when no channel is configured', async () => {
    mockApi(() => Promise.resolve({ data: { success: true, data: DETAIL } }));
    const { container } = render(
      <ProductManagementPopup {...COMMON} config={{ barcodeScannerEnabled: false }} product={GRID_ITEM} />);
    await waitFor(() => expect(saveButton('Update Product')).not.toBeDisabled());
    expect(container.querySelector('.channel-availability')).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Takeaway' })).toBeNull();
  });

  test('Available-on selector lists configured channels and never Takeaway', async () => {
    mockApi(() => Promise.resolve({ data: { success: true, data: DETAIL } }));
    render(<ProductManagementPopup {...COMMON} product={GRID_ITEM} />);
    await waitFor(() => expect(saveButton('Update Product')).not.toBeDisabled());
    expect(screen.getByRole('switch', { name: 'QR Scan' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Table Ordering' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Takeaway' })).toBeNull();
  });

  test('new product: Save is available immediately', () => {
    mockApi(() => new Promise(() => {}));
    render(<ProductManagementPopup {...COMMON} product={null} />);
    expect(saveButton('Create Product')).not.toBeDisabled();
  });
});
