import api from '../../utils/api';
import qrOrderService from '../qrOrderService';

jest.mock('../../utils/api', () => ({ post: jest.fn() }));

it('asks the server to price the cart and sends no amount', async () => {
  api.post.mockResolvedValue({ data: { success: true } });
  await qrOrderService.createPaymentOrder('c1', null, { items: [{ productId: 'p1', quantity: 2 }], currency: 'INR' });

  const [url, body] = api.post.mock.calls[0];
  expect(url).toBe('/api/v1/public/menu/c1/null/payment-order');
  expect(body).not.toHaveProperty('amount');
  expect(body.items).toHaveLength(1);
});
