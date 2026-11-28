var assert = require('node:assert/strict');
var once = require('node:events').once;
var test = require('node:test');
var app = require('../server');
var config = require('../config');
var store = require('../lib/store');

async function useFixture(t) {
  var db = {
    products: [{ id: 1, name: 'Rice', price: 100, hsn: '1006', stock: 4, reserved: 3 }],
    customers: [{ id: 1, openingBalance: 750, totalSettled: 100, creditLimit: 2000 }],
    orders: [],
    nextOrderId: 1,
    nextSettlementId: 1
  };
  t.mock.method(store, 'read', function () { return db; });
  var writes = t.mock.method(store, 'write', function () {});
  var server = app.listen(0, '127.0.0.1');
  t.after(function () {
    server.closeAllConnections();
    return new Promise(function (resolve) { server.close(resolve); });
  });
  await once(server, 'listening');
  var base = 'http://127.0.0.1:' + server.address().port;

  return {
    db: db,
    writes: writes.mock,
    get: function (path, options) { return fetch(base + path, options); },
    post: function (path, body) {
      return fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    }
  };
}

test('checkout and cancellation restore the last sellable unit and reverse the khata charge', async function (t) {
  var fixture = await useFixture(t);
  var placed = await fixture.post('/api/orders', {
    items: [{ id: 1, qty: 1 }], customerId: 1, paymentMode: 'khata', status: 'pending'
  });
  assert.equal(placed.status, 201);
  var order = await placed.json();
  assert.equal(order.total, 105);
  assert.equal(fixture.db.products[0].stock, 3);
  assert.equal(fixture.db.customers[0].balance, 755);

  var cancelled = await fixture.post('/api/orders/' + order.id + '/cancel', {});
  assert.equal(cancelled.status, 200);
  assert.equal((await cancelled.json()).status, 'cancelled');
  assert.equal(fixture.db.products[0].stock, 4);
  assert.equal(fixture.db.products[0].reserved, 3);
  assert.equal(fixture.db.customers[0].balance, 650);
  assert.equal(fixture.writes.callCount(), 2);
});

test('checkout rejects invalid order input before stock or credit changes', async function (t) {
  var fixture = await useFixture(t);
  for (var badOrder of [
    { items: [null] }, { items: 'invalid' },
    { items: [{ id: 1, qty: 0 }] }, { items: [{ id: 1, qty: '1.5' }] },
    { paymentMode: 12 }, { paymentMode: 'other' }, { status: 'cancelled' },
    { customer: 123 }, { customerId: 99 }
  ]) {
    var response = await fixture.post('/api/orders', Object.assign({ items: [{ id: 1, qty: 1 }] }, badOrder));
    assert.equal(response.status, 400, JSON.stringify(badOrder));
    assert.equal(typeof (await response.json()).error, 'string');
  }
  assert.equal(fixture.db.products[0].stock, 4);
  assert.equal(fixture.db.orders.length, 0);
  assert.equal(fixture.writes.callCount(), 0);
});

test('settlement rejects a malformed payment mode before mutating the account', async function (t) {
  var fixture = await useFixture(t);
  var response = await fixture.post('/api/customers/1/settle', { mode: 42, amount: '25' });

  assert.equal(response.status, 400);
  assert.equal(fixture.db.customers[0].totalSettled, 100);
  assert.equal(fixture.db.nextSettlementId, 1);
  assert.equal(fixture.writes.callCount(), 0);
});

test('catalog tax overrides agree across pricing preview, checkout and invoice figures', async function (t) {
  var fixture = await useFixture(t);
  fixture.db.products[0].gstRate = 12;
  var request = { items: [{ id: 1, qty: 1 }] };

  var preview = await fixture.post('/api/pricing/preview', request);
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).totals.tax, 12);

  var placed = await fixture.post('/api/orders', request);
  assert.equal(placed.status, 201);
  var order = await placed.json();
  assert.equal(order.tax, 12);
  assert.equal(order.items[0].gstRate, 12);
  assert.equal(require('../lib/invoice').computeInvoiceFigures(order).rows[0].gstPercent, 12);
});

test('pricing preview rejects malformed lines with a JSON response', async function (t) {
  var fixture = await useFixture(t);
  var response = await fixture.post('/api/pricing/preview', { items: [null] });

  assert.equal(response.status, 400);
  assert.equal(typeof (await response.json()).error, 'string');
  assert.equal(fixture.writes.callCount(), 0);
});

test('admin export accepts a configured bearer credential and requires configuration', async function (t) {
  var fixture = await useFixture(t);
  var original = config.adminKey;
  t.after(function () { config.adminKey = original; });
  var options = { headers: { Authorization: 'Bearer fixture-key' } };

  config.adminKey = 'fixture-key';
  var response = await fixture.get('/api/admin/export', options);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).orders, []);

  config.adminKey = '';
  assert.equal((await fixture.get('/api/admin/export', options)).status, 403);
});

test('product search rejects a repeated filter instead of returning a server error', async function (t) {
  var fixture = await useFixture(t);
  var response = await fixture.get('/api/products?search=rice&search=tea');
  assert.equal(response.status, 400);
  assert.equal(typeof (await response.json()).error, 'string');
});
