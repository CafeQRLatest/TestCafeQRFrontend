// First-time user guide content, keyed by route.
// Add a screen by adding an entry to GUIDES. `match` is tested against router.pathname.
// Keep text short and task-oriented: what the screen is for, then the 3-5 things to do first.
// A step may set `target` (a CSS selector): the tour then highlights that element and floats
// the dialog beside it. No target, or target not on screen, shows the dialog in the centre.

export const GUIDES = [
  {
    id: 'sales-history',
    match: /^\/owner\/sales-history\/?$/,
    title: 'Sales History',
    steps: [
      { heading: 'Switch the segment', body: 'Review every sale in one place. Use these tabs to narrow the list to Completed, Cancelled or live orders.', target: '[data-guide="orders-segments"]' },
      { heading: 'Find an order', body: 'Filter by date and terminal, or search by order number, invoice, product, customer or phone.', target: '[data-guide="orders-filters"]' },
      { heading: 'Table or Board view', body: 'Switch between a detailed table and a card board. Pick whichever is easier on your device.', target: '[data-guide="orders-view-toggle"]' },
      { heading: 'Print a bill', body: 'Use Print on an order to reprint its bill. Choose the print type if more than one is offered.', target: '[data-guide="orders-print"]' },
      { heading: 'Cancel an order', body: 'Use Cancel on an order and enter a reason. The reason is kept so the cancellation can be reviewed later.', target: '[data-guide="orders-cancel"]' },
    ],
  },
  {
    id: 'product-management',
    match: /^\/owner\/product-management\/?$/,
    title: 'Product Management',
    steps: [
      { heading: 'Start with the tabs', body: 'Products, Categories, UOMs and Variants are separate tabs. Set up categories and units first, then add products to them.', target: '.erp-tabs' },
      { heading: 'Find products quickly', body: 'Type a name or code to search your products.', target: '.erp-search-field' },
      { heading: 'Filter the list', body: 'Narrow the list by status (Active by default) and by category.', target: '.erp-filters' },
      { heading: 'Add a product', body: 'Press New Product. Fill in the Basic tab first, then Pricing (sales and purchase prices), then Variants and Upsells if you use them.', target: '[data-guide="new-product"]' },
      { heading: 'Keep the menu clean', body: 'Set unused products to inactive rather than deleting them, so past sales keep their history.', target: '.erp-table tbody tr:first-child td:last-child' },
    ],
  },
  {
    id: 'purchase-orders',
    match: /^\/owner\/(purchase-orders|purchases)\/?$/,
    title: 'Purchase Orders',
    steps: [
      { heading: 'Choose the vendor', body: 'Start by picking the vendor you are ordering from.', target: 'main .nice-select-trigger' },
      { heading: 'Add products', body: 'Search for each product and add it with its quantity and cost.', target: '[class*="Purchasing_product-search-bar"]' },
      { heading: 'Save or complete', body: 'Complete Order records the purchase and updates warehouse stock. Save as Draft keeps it for later without touching stock.', target: '[class*="Purchasing_btn-primary"]' },
      { heading: 'Past orders', body: 'Open PO History to receive goods, or void an order entered by mistake. A received order cannot be received twice.', target: '[class*="Purchasing_btn-header-amber"]' },
      { heading: 'Enter a bill faster', body: 'Scan a supplier bill with AI, or import the lines from an Excel file.', target: '.btn-scan-ai, .btn-import-excel' },
    ],
  },
  {
    id: 'main-menu',
    match: /^\/owner\/main-menu\/?$/,
    title: 'Business Suite',
    steps: [
      { heading: 'Your starting point', body: 'The Business Suite lists every area you have access to. Tap a tile to open it.', target: '.card-grid' },
      { heading: 'Search', body: 'Use the search box to jump straight to a screen by name.', target: '.super-search-wrapper' },
      { heading: 'Missing something?', body: 'You only see screens your role is allowed to use, and modules switched on in Configuration. Ask the owner if you need more access.', target: '.sidebar-desktop, .hamburger-btn' },
    ],
  },
  {
    id: 'configurations',
    match: /^\/owner\/configurations\/?$/,
    title: 'System Configuration',
    steps: [
      { heading: 'What this screen is for', body: 'Turn modules on or off and set business rules such as tax, round-off, print templates and hardware. Use these tabs to move between sections.', target: '.segmented-tabs' },
      { heading: 'Find a setting fast', body: 'Search by name to jump to any switch. First-Time User Guide is one of them and is off by default.', target: '.config-search' },
      { heading: 'Save your changes', body: 'Changes apply only after you save. Staff may need to refresh to see them.', target: '.action-footer .btn-primary' },
    ],
  },
  // POS has two views on one route. `when` picks the guide for the view currently on screen.
  {
    id: 'pos-billing',
    match: /^\/owner\/(pos-sales|sales)\/?$/,
    when: '[data-guide="pos-search"]',
    title: 'Point of Sale',
    steps: [
      { heading: 'Kitchen or Settle', body: 'Choose the first option (Kitchen or Pay Later) to save the order now and take payment later, or Settle to bill and take payment straight away.', target: '[data-guide="pos-mode"]' },
      { heading: 'Find a product', body: 'Search by name or code, or pick a category, then tap Add to put the item on the order.', target: '[data-guide="pos-search"]' },
      { heading: 'Add the customer', body: 'If the customer already exists, type their name or phone to pick them. Otherwise enter new details or leave it blank.', target: '[data-guide="pos-customer"]' },
      { heading: 'Send or complete', body: 'Review the cart, then press this button. It sends the order to the kitchen, or opens payment to complete the sale, depending on the mode you chose.', target: '[data-guide="pos-submit"]' },
    ],
  },
  {
    id: 'pos-order-type',
    match: /^\/owner\/(pos-sales|sales)\/?$/,
    title: 'Point of Sale',
    steps: [
      { heading: 'Pick the order type', body: 'Switch between Table, Order (takeaway) and Delivery. The number shows how many live orders each one has.', target: '.pos-segmented-container' },
      { heading: 'Take an order', body: 'Tap a free table to start a new order for it. For takeaway or delivery use the New Order button.', target: '.tbs, .board-new-order-card, .pos-new-cube' },
      { heading: 'Settle a running order', body: 'Live orders appear as cards. Press Settle Payment on a card to take payment and close it.', target: '.lob-settle' },
    ],
  },
  {
    id: 'orders',
    match: /^\/owner\/orders\/?$/,
    title: 'Orders',
    steps: [
      { heading: 'Live and past orders', body: 'See orders as they come in and track them through to completion.', target: '[data-guide="orders-segments"]' },
      { heading: 'Standard or Board view', body: 'Switch views to suit your screen. Board view groups orders as cards.', target: '[data-guide="orders-view-toggle"]' },
      { heading: 'Start a new order', body: 'Press New Order to open the POS and take an order.', target: '[data-guide="orders-new"]' },
      { heading: 'Act on an order', body: 'Open an order to change its table, print it, or download its PDF invoice.', target: '[data-guide="orders-table"]' },
    ],
  },
  {
    id: 'stock',
    match: /^\/owner\/(stock-|stock$)/,
    title: 'Stock',
    steps: [
      { heading: 'Find the product', body: 'Keep an accurate count of what you hold. Search for the product you want to count or move.', target: '.catalog-search-wrap, .erp-search-field' },
      { heading: 'Adjust or transfer', body: 'Record an adjustment to correct a count, or a transfer to move stock between locations. Both leave an audit trail.', target: '.action-prime' },
      { heading: 'Review with reports', body: 'Use History to check earlier adjustments, transfers and stock value over a period.', target: '.history-header-btn' },
    ],
  },
  {
    id: 'expenses',
    match: /^\/owner\/expenses\/?$/,
    title: 'Expenses',
    steps: [
      { heading: 'Record spending', body: 'Add each expense with its date, category and amount so profit reports stay accurate.', target: '[class*="Expenses_eab-btn"][class*="Expenses_primary"]' },
      { heading: 'Filter the list', body: 'Filter by date, status, category, payment type or branch.', target: '[class*="Expenses_exp-filter-bar"]' },
      { heading: 'Export', body: 'Export the list to Excel or CSV when you need it for your accountant.', target: '[class*="Expenses_export"]' },
    ],
  },
  {
    id: 'partners',
    match: /^\/owner\/partners\/?$/,
    title: 'Partners',
    steps: [
      { heading: 'Customers and vendors', body: 'Keep the people and companies you trade with in one directory. Switch between them here.', target: '.erp-tabs' },
      { heading: 'Find a partner', body: 'Search by name, phone or email, or filter by status.', target: '.erp-search-field' },
      { heading: 'Add a partner', body: 'Add a customer or vendor, or edit or delete an existing one. Vendors are used on purchase orders.', target: '.erp-btn.primary' },
      { heading: 'Export contacts', body: 'Export as CSV or vCard to import into your phone or WhatsApp contacts.', target: '.erp-btn.secondary' },
    ],
  },
  {
    id: 'reports',
    match: /^\/owner\/(reports|tax-reports|gst-returns|purchase-reports|product-cost-report)\/?$/,
    title: 'Reports',
    steps: [
      { heading: 'Pick a report', body: 'Choose the kind of report: sales, purchases, expenses, profit and loss, or payment balances.', target: '.rpt-toggle-container' },
      { heading: 'Choose a period', body: 'Set the date range first. Every figure on the page follows it.', target: '.rpt-dates' },
      { heading: 'Go deeper', body: 'Use these tabs to see the same period by invoice, item, payment method, tax and more.', target: '.rpt-sales-subtabs' },
      { heading: 'Read and export', body: 'Review the totals, then export or print the report if you need a copy.', target: '.rpt-sales-toolbar' },
    ],
  },
  {
    id: 'hr',
    match: /^\/owner\/hr(\/|$)/,
    title: 'Payroll & HR',
    steps: [
      { heading: 'What this area is for', body: 'Manage employees, timesheets, leaves, advances and payroll. Each tab is one part of the cycle.', target: '.segmented-tabs' },
      { heading: 'Set up first', body: 'Add employees and review the HR settings and salary components before you process payroll.', target: '.tab-view-content .btn-primary' },
      { heading: 'Process payroll', body: 'Once timesheets and leaves are up to date, use Run Payroll to review and process each period.', target: '.segmented-tab:last-child' },
    ],
  },
  {
    id: 'admin',
    match: /^\/admin\//,
    title: 'Administration',
    steps: [
      { heading: 'Add a record', body: 'Manage users, organisations, warehouses, terminals and devices. Press + to add a new one.', target: '.v2-add-btn' },
      { heading: 'Find a record', body: 'Search the list, then pick a record to edit it.', target: '.sidebar-search-box' },
      { heading: 'Be careful with access', body: 'Changes here affect who can sign in and what they can see. Review before you save.', target: '.v2-prime-save' },
    ],
  },
];

// Used when a screen has no dedicated guide yet.
export function genericGuide(pageTitle) {
  const name = pageTitle || 'this screen';
  return {
    id: 'generic',
    title: name,
    steps: [
      { heading: `Welcome to ${name}`, body: 'Use the menu on the left to move between screens. Your role decides which ones you can see.', target: '.sidebar-desktop, .hamburger-btn' },
      { heading: 'Search and filter', body: 'Where a list is shown, use the search box and filters at the top to find records quickly.', target: 'input[type="search"], input[placeholder*="Search" i]' },
      { heading: 'Need this again?', body: 'Tap the ? button at the bottom right at any time to reopen this guide.', target: '.ug-fab' },
    ],
  };
}

function isOnScreen(selector) {
  if (typeof document === 'undefined') return false;
  try { return !!document.querySelector(selector); } catch { return false; }
}

// `when` (optional) is a selector that must exist for that guide to apply, so one route can
// have a guide per view (e.g. POS order-type panel vs billing screen).
export function findGuide(pathname, pageTitle) {
  const hit = GUIDES.find((g) => g.match.test(pathname || '') && (!g.when || isOnScreen(g.when)));
  return hit || genericGuide(pageTitle);
}
