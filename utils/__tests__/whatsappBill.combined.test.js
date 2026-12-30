jest.mock('../api', () => ({ __esModule: true, default: { post: jest.fn().mockResolvedValue({ data: {} }) } }));
jest.mock('../invoicePdf', () => ({ generateInvoicePdfDoc: jest.fn().mockResolvedValue({ pdfBase64: 'JVBERx', filename: 'bill.pdf' }) }));

import api from '../api';
import { generateInvoicePdfDoc } from '../invoicePdf';
import { sendWhatsAppBillWithPdf } from '../whatsappBill';

it('sends one combined PDF addressed by the first order', async () => {
  const bill = { isCombinedBill: true, id: 'bill-b1' };
  await sendWhatsAppBillWithPdf({ order: bill, orderId: 'a', phone: '9999999999' });
  expect(generateInvoicePdfDoc.mock.calls[0][0].id).toBe('bill-b1');
  expect(api.post).toHaveBeenCalledWith('/api/v1/whatsapp/send-order-bill', expect.objectContaining({ orderId: 'a', pdfBase64: 'JVBERx', mergedBill: 'true' }));
});
