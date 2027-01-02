import { sendWithStockConfirm } from '../stockWarning';

const warning = { response: { data: { message: "STOCK_WARNING: 'Item' is out of stock" } } };
const proceed = ({ onConfirm }) => onConfirm();
const decline = ({ onCancel }) => onCancel();

describe('sendWithStockConfirm', () => {
  it('resends as confirmed when the user proceeds past a stock warning', async () => {
    const send = jest.fn().mockRejectedValueOnce(warning).mockResolvedValueOnce('saved');
    await expect(sendWithStockConfirm(proceed, send)).resolves.toEqual({ res: 'saved', confirmed: true });
    expect(send.mock.calls).toEqual([[false], [true]]);
  });

  it('sends nothing more when the user declines', async () => {
    const send = jest.fn().mockRejectedValue(warning);
    await expect(sendWithStockConfirm(decline, send)).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('passes other errors through without asking', async () => {
    const other = { response: { status: 409, data: { message: 'Order was changed' } } };
    const ask = jest.fn();
    await expect(sendWithStockConfirm(ask, jest.fn().mockRejectedValue(other))).rejects.toBe(other);
    expect(ask).not.toHaveBeenCalled();
  });

  it('carries an earlier confirmation into the next request', async () => {
    const send = jest.fn().mockResolvedValue('paid');
    await sendWithStockConfirm(proceed, send, 'settle', true);
    expect(send).toHaveBeenCalledWith(true);
  });
});
