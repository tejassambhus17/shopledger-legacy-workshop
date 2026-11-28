var assert = require('node:assert/strict');
var test = require('node:test');
var dates = require('../lib/dates');
var inventory = require('../lib/inventory');
var ledger = require('../lib/ledger');
var orders = require('../lib/orders');
var pricing = require('../lib/pricing');

test('stock checks allow all sellable units and preserve wholesale holds', function () {
  var products = [{ id: 1, stock: 4, reserved: 3 }];
  var items = [{ id: 1, qty: 1 }];

  assert.deepEqual(inventory.check(products, items), { ok: true });
  inventory.reserve(products, items);
  assert.deepEqual(products, [{ id: 1, stock: 3, reserved: 3 }]);
  assert.equal(inventory.getSellableStock(products[0]), 0);
  assert.equal(inventory.check(products, items).ok, false);
});

test('stock checks combine duplicate lines for the same product', function () {
  var products = [{ id: 1, name: 'Rice', stock: 5, reserved: 2 }];
  assert.equal(inventory.check(products, [{ id: 1, qty: 2 }, { id: '1', qty: 2 }]).ok, false);
  assert.equal(inventory.check(products, [{ id: 1, qty: 2 }, { id: '1', qty: 1 }]).ok, true);
});

test('cancelling a khata order restocks it once without releasing wholesale holds', function () {
  var db = {
    products: [{ id: 1, stock: 3, reserved: 2 }],
    customers: [{ id: 1, openingBalance: 40, totalBilled: 100, totalSettled: 25 }],
    orders: [{ id: 7, status: 'pending', paymentMode: 'khata', customerId: 1, total: 100,
      items: [{ id: 1, qty: 2 }] }]
  };

  assert.equal(orders.cancel(db, 7, 'Undelivered').ok, true);
  assert.equal(orders.cancel(db, 7).ok, false);
  assert.equal(db.orders[0].status, 'cancelled');
  assert.deepEqual(db.products, [{ id: 1, stock: 5, reserved: 2 }]);
  assert.equal(db.customers[0].balance, 15);
});

test('order history sorts across years and filters inclusive mixed-format dates', function () {
  var db = { orders: [
    { id: 1, date: '28/12/2021' }, { id: 2, date: '30/01/2022' },
    { id: 3, date: '15/03/2022' }, { id: 4, date: '2022-03-15' }
  ] };
  function ids(list) { return list.map(function (order) { return order.id; }); }

  assert.deepEqual(ids(orders.list(db)), [4, 3, 2, 1]);
  assert.deepEqual(ids(orders.list(db, { from: '2022-01-30', to: '15/03/2022' })), [4, 3, 2]);
  assert.deepEqual(ids(orders.list(db, { to: '2022-01-01' })), [1]);
  assert.deepEqual(ids(db.orders), [1, 2, 3, 4]);
  assert.equal(dates.getFiscalYear('31/03/2022'), 'FY21-22');
  assert.equal(dates.getFiscalYear('2022-04-01'), 'FY22-23');
});

test('a settlement from the form adds numerically and updates the customer balance', function () {
  var db = {
    customers: [{ id: 1, openingBalance: 2432.01, totalBilled: 0, totalSettled: 1200 }],
    nextSettlementId: 9
  };
  var result = ledger.recordSettlement(db, 1, '500', 'upi');

  assert.equal(result.ok, true);
  assert.equal(result.customer.totalSettled, 1700);
  assert.equal(result.customer.balance, 732.01);
  assert.equal(result.settlement.amount, 500);
  assert.equal(ledger.listCustomers(db)[0].balance, 732.01);
});

test('invalid and sub-paise settlement amounts leave the ledger untouched', function () {
  var db = { customers: [{ id: 1 }], nextSettlementId: 9 };
  for (var amount of ['abc', '', 'Infinity', Infinity, [10], true, -1, 0, 0.001, 0.009, 1e20]) {
    assert.equal(ledger.recordSettlement(db, 1, amount).ok, false, String(amount));
  }
  assert.deepEqual(db, { customers: [{ id: 1 }], nextSettlementId: 9 });
});

test('a settlement initializes a missing total and rounds to paise', function () {
  var db = { customers: [{ id: 1, openingBalance: 75 }], nextSettlementId: 9 };
  var result = ledger.recordSettlement(db, 1, 20.125);

  assert.equal(result.customer.totalSettled, 20.13);
  assert.equal(result.customer.balance, 54.87);
  assert.equal(result.settlement.amount, 20.13);
});

test('the credit limits displayed to staff are the limits enforced at checkout', function () {
  var db = { customers: [{ id: 1, creditLimit: 0 }, { id: 2 }] };

  assert.deepEqual(ledger.listCustomers(db).map(function (customer) { return customer.creditLimit; }), [0, 5000]);
  assert.equal(ledger.chargeOrderToKhata(db, 1, 1).ok, false);
  assert.equal(ledger.chargeOrderToKhata(db, 2, 5001).ok, false);
  assert.equal(ledger.chargeOrderToKhata(db, 2, 5000).ok, true);
});

test('rounded line discounts add up to the advertised coupon and charged amount', function () {
  var lines = [
    { price: 300, qty: 1, hsn: '1006' },
    { price: 300, qty: 1, hsn: '0405' },
    { price: 300, qty: 1, hsn: '0902' }
  ];
  var billed = pricing.computeTotals(lines, 'FLAT50');

  assert.equal(billed.discount, 50);
  assert.equal(pricing.round2(billed.lines.reduce(function (total, line) { return total + line.discount; }, 0)), 50);
  assert.equal(pricing.round2(billed.lines.reduce(function (total, line) { return total + line.net; }, 0)), billed.total);
});

test('full-length HSN codes use configured four-digit rates', function () {
  var billed = pricing.computeTotals([{ price: 100, qty: 1, hsn: ' 04051000 ' }]);
  assert.equal(billed.tax, 12);
});
