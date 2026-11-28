var assert = require('node:assert/strict');
var test = require('node:test');
var invoice = require('../lib/invoice');
var pricing = require('../lib/pricing');
var reports = require('../lib/reports');

function makeOrder(items, coupon) {
  var billed = pricing.computeTotals(items, coupon);
  return {
    id: 101,
    date: '01/02/2022',
    items: items,
    coupon: coupon || '',
    subtotal: billed.subtotal,
    discount: billed.discount,
    tax: billed.tax,
    total: billed.total
  };
}

test('invoice displays the billed total and GST for a mixed-rate order with a capped coupon', function () {
  var order = makeOrder([
    { name: 'Rice', hsn: '1006', price: 600, qty: 2 },
    { name: 'Ghee', hsn: '0405', price: 800, qty: 1 }
  ], 'SAVE10');
  var figures = invoice.computeInvoiceFigures(order);
  var html = invoice.render(order);

  assert.equal(figures.total, 1994.30);
  assert.equal(figures.tax, 144.30);
  assert.deepEqual([figures.cgst, figures.sgst], [72.15, 72.15]);
  assert.deepEqual(figures.rows.map(function (row) {
    return [row.gstPercent, row.lineTax];
  }), [[5, 55.50], [12, 88.80]]);
  assert.match(html, /Invoice Total<\/td><td class="r">₹1994\.30/);
  assert.match(html, /Total GST\)<\/td><td class="r">₹144\.30/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
  assert.equal(reports.getGstReconciliation({ orders: [order] }).mismatchCount, 0);
});

test('invoice preserves recorded figures and warns when historical GST cannot be reconstructed', function () {
  var order = makeOrder([{ name: 'Tea', price: 100, qty: 1 }]);
  order.tax = 17;
  order.total = 117;
  var html = invoice.render(order);

  assert.match(html, /Invoice Total<\/td><td class="r">₹117\.00/);
  assert.match(html, /Total GST\)<\/td><td class="r">₹17\.00/);
  assert.match(html, /Accountant Reconciliation Notice/);
});

test('invoice and checkout agree for a single line at the default rate without a coupon', function () {
  var order = makeOrder([{ name: 'Tea', sku: 'TEA', hsn: '0902', price: 100, qty: 2 }]);

  assert.equal(order.tax, 36);
  assert.equal(order.total, 236);
  assert.deepEqual(invoice.computeInvoiceFigures(order), {
    subtotal: 200, discount: 0, tax: 36, cgst: 18, sgst: 18, total: 236,
    rows: [{ name: 'Tea', sku: 'TEA', hsn: '0902', qty: 2, price: 100, gstPercent: 18, line: 200, lineTax: 36 }]
  });
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('checkout applies a capped coupon proportionally before calculating GST by HSN slab', function () {
  var billed = pricing.computeTotals([
    { name: 'Rice', hsn: '1006', price: 600, qty: 2 },
    { name: 'Ghee', hsn: '0405', price: 800, qty: 1 }
  ], 'SAVE10');

  assert.deepEqual(billed.lines.map(function (line) {
    return [line.gstPercent, line.discount, line.tax];
  }), [[5, 90, 55.50], [12, 60, 88.80]]);
  assert.deepEqual([billed.discount, billed.tax, billed.cgst, billed.sgst, billed.total],
    [150, 144.30, 72.15, 72.15, 1994.30]);
});

test('invoice uses checkout GST rules for percentage, zero, and decimal rates', function () {
  var order = makeOrder([
    { name: 'Percentage rate', gstRate: 5, price: 100, qty: 1 },
    { name: 'Zero rate', gstRate: 0, price: 100, qty: 1 },
    { name: 'Decimal rate', gstRate: 0.05, price: 100, qty: 1 }
  ]);
  var figures = invoice.computeInvoiceFigures(order);

  assert.equal(order.tax, 10);
  assert.deepEqual(figures.rows.map(function (row) {
    return [row.gstPercent, row.lineTax];
  }), [[5, 5], [0, 0], [5, 5]]);
  assert.deepEqual([figures.tax, figures.cgst, figures.sgst, figures.total], [10, 5, 5, 310]);
});

test('invoice totals GST rounded at each line, like checkout', function () {
  var order = makeOrder([
    { name: 'Line A', price: 0.10, qty: 1 },
    { name: 'Line B', price: 0.10, qty: 1 },
    { name: 'Line C', price: 0.10, qty: 1 }
  ]);
  var figures = invoice.computeInvoiceFigures(order);

  assert.equal(order.tax, 0.06);
  assert.equal(order.total, 0.36);
  assert.deepEqual(figures.rows.map(function (row) { return row.lineTax; }), [0.02, 0.02, 0.02]);
  assert.deepEqual([figures.tax, figures.cgst, figures.sgst, figures.total], [0.06, 0.03, 0.03, 0.36]);
});

test('invoice recalculation ignores coupon codes below the minimum or marked inactive', function () {
  var items = [{ name: 'Tea', price: 100, qty: 1 }];
  // These stored-order shapes are rejected at checkout today.
  var belowMinimum = makeOrder(items, 'FLAT50');
  var expired = makeOrder(items, 'DIWALI20');

  assert.deepEqual([belowMinimum.discount, expired.discount], [0, 0]);
  assert.equal(invoice.computeInvoiceFigures(belowMinimum).discount, 0);
  assert.equal(invoice.computeInvoiceFigures(expired).discount, 0);
  expired.discount = 20;
  assert.match(invoice.render(expired), /Coupon Discount \(DIWALI20\)<\/td><td[^>]*>-₹20\.00/);
});

test('reconciliation and the invoice both flag a GST-only mismatch', function () {
  var order = makeOrder([{ name: 'Tea', price: 100, qty: 1 }]);
  order.tax = 17;
  var cancelled = Object.assign({}, order, { id: 102, status: 'cancelled', total: 100 });
  var result = reports.getGstReconciliation({ orders: [order, cancelled] });

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.totalDelta, 0);
  assert.deepEqual(result.rows, [{
    orderId: 101, date: '01/02/2022', customer: 'Walk-in', coupon: '',
    ledgerSubtotal: 100, ledgerDiscount: 0, ledgerTax: 17, ledgerTotal: 118,
    invoiceDiscount: 0, invoiceTax: 18, invoiceTotal: 118, delta: 0, matched: false
  }]);
  assert.match(invoice.render(order), /Accountant Reconciliation Notice/);
});
