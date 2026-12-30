/** @jest-environment jsdom */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import BillMergePanel from '../../components/BillMergePanel';
import { previewBill } from '../billApi';

jest.mock('../billApi', () => ({ previewBill: jest.fn() }));

const order = (id, no, table, total) => ({ id, orderNo: String(no), tableNumber: table, fulfillmentType: 'DINE_IN', grandTotal: total });
const target = order('t', 1, 't18', 1000);
const many = [
  order('a', 2, 't13', 94.5), order('b', 3, 't12 + t16', 10500), order('c', 4, 't5', 315.92),
  order('d', 5, 'a55', 400), order('e', 6, 't27', 452.42), order('f', 7, 't11', 1000),
];
const money = (v) => `€${Number(v).toFixed(2)}`;
const open = (candidates = many) => render(
  <BillMergePanel target={target} candidates={candidates} money={money} onClose={jest.fn()} onSettle={jest.fn()} />,
);
const box = (no) => screen.getByRole('checkbox', { name: new RegExp(`Order #${no} `) });

beforeEach(() => {
  previewBill.mockReset();
  previewBill.mockResolvedValue({ total: 1094.5 });
});

it('marks the current order and shows no action buttons until one more order is ticked', () => {
  open();
  expect(screen.getByText('This order')).toBeTruthy();
  expect(screen.getByText('Select at least one more order')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Settle' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
});

it('shows the server total once, and enables Settle', async () => {
  open();
  fireEvent.click(box(2));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Settle' }).disabled).toBe(false));
  expect(screen.getAllByText('€1094.50')).toHaveLength(1);
  expect(screen.getByText('2 orders · 2 tables')).toBeTruthy();
  expect(previewBill).toHaveBeenLastCalledWith(['t', 'a']);
});

it('filters by table or order number and keeps what was already ticked', () => {
  open();
  fireEvent.click(box(2));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 't16' } });
  expect(screen.queryByRole('checkbox', { name: /Order #2 / })).toBeNull();
  expect(box(3)).toBeTruthy();
  expect(screen.getByText('2 orders · 2 tables')).toBeTruthy();
});

it('selects all shown orders, then clears them', () => {
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
  expect(screen.getByText('7 orders · 8 tables')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(screen.getByText('Select at least one more order')).toBeTruthy();
});

it('shows every table of an order on its card', () => {
  open([order('a', 2, 't10 + t4 + t3 + t6 + t14 + t15 + t19', 5)]);
  ['t10', 't4', 't3', 't6', 't14', 't15', 't19'].forEach((t) => expect(screen.getByText(t)).toBeTruthy());
});

it('counts only real tables, not order types', () => {
  open([{ id: 'z', orderNo: '9', fulfillmentType: 'TAKEAWAY', grandTotal: 50 }]);
  fireEvent.click(box(9));
  expect(screen.getByText('2 orders · 1 table')).toBeTruthy();
});

it('keeps the current order ticked and locked', () => {
  open();
  expect(box(1).checked).toBe(true);
  expect(box(1).disabled).toBe(true);
});

it('offers no search box for a short list', () => {
  open(many.slice(0, 2));
  expect(screen.queryByRole('searchbox')).toBeNull();
});

it('labels a takeaway order by its type and finds it by that word', () => {
  const takeaway = { id: 'z', orderNo: '9', fulfillmentType: 'TAKEAWAY', grandTotal: 50 };
  open([...many, takeaway]);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'takeaway' } });
  expect(box(9)).toBeTruthy();
  expect(screen.getByText('Takeaway')).toBeTruthy();
});

it('cancels all ticked orders only after a reason is given', async () => {
  const onCancelOrders = jest.fn(() => Promise.resolve());
  const onClose = jest.fn();
  render(<BillMergePanel target={target} candidates={many} money={money} onClose={onClose} onSettle={jest.fn()} onCancelOrders={onCancelOrders} />);
  expect(screen.queryByRole('button', { name: 'Cancel orders' })).toBeNull();
  fireEvent.click(box(2));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel orders' }));
  expect(onCancelOrders).not.toHaveBeenCalled();
  const confirm = screen.getByRole('button', { name: 'Cancel 2 orders' });
  expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: 'Reason for cancelling' }), { target: { value: ' wrong table ' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(onCancelOrders).toHaveBeenCalledWith([target, many[0]], 'wrong table'));
  expect(onClose).not.toHaveBeenCalled();
});

it('keeps the orders when the confirmation is backed out of', () => {
  const onCancelOrders = jest.fn();
  render(<BillMergePanel target={target} candidates={many} money={money} onClose={jest.fn()} onSettle={jest.fn()} onCancelOrders={onCancelOrders} />);
  fireEvent.click(box(2));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel orders' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep orders' }));
  expect(screen.getByRole('button', { name: 'Settle' })).toBeTruthy();
  expect(onCancelOrders).not.toHaveBeenCalled();
});
