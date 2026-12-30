// Order types an existing order can be shown with. Takeaway has no config switch,
// so it is always available. The order's current type stays listed even if that
// feature has since been turned off.
export function getOrderTypeOptions(currentType, { tablesOn, deliveryOn }) {
  return [
    { key: 'DINE_IN', label: 'Dine-in', show: tablesOn },
    { key: 'TAKEAWAY', label: 'Takeaway', show: true },
    { key: 'DELIVERY', label: 'Delivery', show: deliveryOn },
  ]
    .filter(o => o.show || o.key === currentType)
    .map(({ key, label }) => ({ key, label }));
}

export function canSwitchOrderType(currentType, flags) {
  return getOrderTypeOptions(currentType, flags).some(o => o.key !== currentType);
}
