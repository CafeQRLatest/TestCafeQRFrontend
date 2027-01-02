// The cart total to show: the server's quote once it matches the cart, else the menu prices.
export function qrBill(quote, cartKey, subtotal) {
  if (!quote || quote.key !== cartKey) return { total: subtotal, tax: 0, confirmed: false };
  const total = Number(quote.total);
  return { total, tax: Math.max(0, Math.round((total - subtotal) * 1000) / 1000), confirmed: true };
}
