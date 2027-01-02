const upper = (value) => String(value || '').toUpperCase();
const isVoidValue = (value) => upper(value) === 'VOID' || upper(value) === 'VOIDED';

export function isPaymentVoid(payment) {
  return isVoidValue(payment?.docStatus) || isVoidValue(payment?.status) || upper(payment?.isactive) === 'N';
}

// Cancelling a sale sets the order's paymentStatus to VOID; a paid purchase bill keeps its status.
export function isInvoiceVoid(order, invoice) {
  return isVoidValue(order?.paymentStatus || order?.payment_status)
    || isVoidValue(invoice?.docStatus) || isVoidValue(invoice?.status);
}
