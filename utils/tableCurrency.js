// QR guests are not signed in, so currency display comes from the public table data, not staff settings.
export function tableCurrency(tableInfo) {
  const decimals = tableInfo?.currencyDecimalPlaces;
  return {
    symbol: tableInfo?.currencySymbol || (tableInfo?.currencyCode ? `${tableInfo.currencyCode} ` : ''),
    decimals: Number.isInteger(decimals) ? decimals : 2,
  };
}
