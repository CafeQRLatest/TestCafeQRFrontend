/** @jest-environment jsdom */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MergedBillDetail from '../../components/MergedBillDetail';
import api from '../api';
import { downloadInvoicePdf } from '../invoicePdf';

jest.mock('../api', () => ({ get: jest.fn() }));
jest.mock('../billApi', () => ({ printBill: jest.fn() }));
jest.mock('../cloudPrintStation', () => ({ localPrintWillHandleKind: () => false }));
jest.mock('../invoicePdf', () => ({ downloadInvoicePdf: jest.fn(() => Promise.resolve()) }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ canPrintOrder: true }) }));
jest.mock('../../context/NotificationContext', () => ({ useNotification: () => ({ notify: jest.fn() }) }));
jest.mock('../../components/KotPrint', () => () => null);

const orders = [
  { id: 'a', tableNumber: 't18', orderNo: 'SO-1', invoiceNo: 'INV-1', grandTotal: 1000 },
  { id: 'b', tableNumber: 't13', orderNo: 'SO-2', invoiceNo: 'INV-2', grandTotal: 73.5 },
];

const open = async (props = {}) => {
  api.get.mockResolvedValue({ data: { data: { billNo: 'MB-1', total: 1073.5, orders: props.orders || orders } } });
  const handlers = { onView: jest.fn(), onEdit: jest.fn(), onCancel: jest.fn() };
  render(<MergedBillDetail billGroupId="g" money={(v) => `€${v.toFixed(2)}`} onClose={jest.fn()} {...handlers} />);
  await waitFor(() => expect(screen.getByText('€1073.50')).toBeTruthy());
  return handlers;
};
const button = (name) => screen.getByRole('button', { name });

it('opens the order from its number only, with no per-order actions', async () => {
  const { onView } = await open();
  fireEvent.click(button('SO-2'));
  expect(onView).toHaveBeenLastCalledWith(orders[1], 'order');
  expect(screen.queryByText('INV-1')).toBeNull();
  expect(screen.getByText('SO-1, SO-2')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'INV-1' })).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
});

it('asks which order to edit when the bill has several', async () => {
  const { onEdit } = await open();
  fireEvent.click(button('Edit'));
  expect(onEdit).not.toHaveBeenCalled();
  fireEvent.click(button('Edit Table t13'));
  expect(onEdit).toHaveBeenCalledWith(orders[1]);
});

it('cancels every order still on the bill', async () => {
  const cancelled = { id: 'c', tableNumber: 't5', orderNo: 'SO-3', orderStatus: 'CANCELLED', grandTotal: 5 };
  const { onCancel } = await open({ orders: [...orders, cancelled] });
  fireEvent.click(button('Cancel bill'));
  expect(onCancel).toHaveBeenCalledWith(orders);
});

it('makes one invoice for the whole bill', async () => {
  await open();
  fireEvent.click(button('Invoice'));
  await waitFor(() => expect(downloadInvoicePdf).toHaveBeenCalled());
  expect(downloadInvoicePdf.mock.calls[0][0]).toMatchObject({ invoiceNo: 'INV-1, INV-2', grandTotal: 1073.5 });
});
