var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var test = require('node:test');
var vm = require('node:vm');

var script = fs.readFileSync(path.join(__dirname, '../public/js/app.js'), 'utf8');

function loadBrowser() {
  var nodes = new Map();
  var requests = [];
  function element(id) {
    if (!nodes.has(id)) {
      var node = { value: '', style: {}, disabled: false };
      if (id === 'customer-select' || id === 'settle-customer') {
        Object.defineProperty(node, 'innerHTML', {
          set: function (html) { this.value = (/<option value="([^"]*)"/.exec(html) || [])[1] || ''; }
        });
      }
      nodes.set(id, node);
    }
    return nodes.get(id);
  }
  function Request() {}
  Request.prototype.open = function (method, url) { this.url = url; };
  Request.prototype.setRequestHeader = function () {};
  Request.prototype.send = function () { requests.push(this); };
  Request.prototype.respond = function (status, body) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload();
  };
  Request.prototype.fail = function () { if (this.onerror) this.onerror(); };

  var browser = vm.createContext({
    window: {},
    document: { getElementById: element, querySelector: element, querySelectorAll: function () { return []; } },
    XMLHttpRequest: Request
  });
  vm.runInContext(script, browser);
  requests.length = 0;
  browser.allProducts = [{ id: 1, name: 'Rice & Dal', price: 100 }];
  return { browser: browser, element: element, requests: requests };
}

test('a late cart preview cannot overwrite a newer result or refill a cleared cart', function () {
  var view = loadBrowser();
  view.browser.window.stepQty(1, 1);
  view.browser.window.stepQty(1, 1);
  view.requests[1].respond(200, { totals: { total: 210 } });
  view.requests[0].respond(200, { totals: { total: 105 } });
  assert.equal(view.element('preview-total').textContent, '₹210.00');

  view.browser.window.stepQty(1, 1);
  view.element('clear-cart').onclick();
  view.requests[2].respond(200, { totals: { total: 315 } });
  assert.equal(view.element('preview-total').textContent, '₹0.00');
});

test('checkout submits once while pending and recovers from a network error', function () {
  var view = loadBrowser();
  view.browser.cartQuantities[1] = 1;
  var place = view.element('place');
  place.onclick();
  place.onclick();

  assert.equal(view.requests.filter(function (request) { return request.url === '/api/orders'; }).length, 1);
  assert.equal(place.disabled, true);
  view.requests[0].fail();
  assert.equal(place.disabled, false);
  assert.equal(view.element('msg').className, 'err');
  assert.equal(view.browser.cartQuantities[1], 1);
});

test('a settlement submits only once while pending', function () {
  var view = loadBrowser();
  view.element('settle-customer').value = '1';
  view.element('settle-amount').value = '500';
  var settle = view.element('btn-record-settlement');
  settle.onclick();
  settle.onclick();

  assert.equal(view.requests.length, 1);
  assert.equal(settle.disabled, true);
  view.requests[0].respond(201, { customer: { name: 'Shop & Sons', balance: 20 } });
  assert.equal(settle.disabled, false);
  assert.equal(view.element('settle-amount').value, '');
});

test('order and settlement table text preserves ordinary punctuation', function () {
  var view = loadBrowser();
  view.browser.loadOrders();
  view.requests[0].respond(200, [{ id: 1, customer: 'Rice & Dal' }]);
  assert.match(view.element('#orders tbody').innerHTML, /Rice &amp; Dal/);

  view.browser.renderKhataTable([], [{ customerName: 'Shop & Sons', note: 'Tea & Snacks' }]);
  assert.match(view.element('settlements-list').innerHTML, /Shop &amp; Sons/);
  assert.match(view.element('settlements-list').innerHTML, /Tea &amp; Snacks/);
});

test('a late history response cannot overwrite the results for newer filters', function () {
  var view = loadBrowser();
  view.element('orders-search').value = 'Older';
  view.browser.loadOrders();
  view.element('orders-search').value = 'Newer';
  view.browser.loadOrders();
  view.requests[1].respond(200, [{ id: 2, customer: 'Newer' }]);
  view.requests[0].respond(200, [{ id: 1, customer: 'Older' }]);
  assert.match(view.element('#orders tbody').innerHTML, /Newer/);
});

test('refreshing customer balances keeps the selected account', function () {
  var view = loadBrowser();
  view.element('customer-select').value = '2';
  view.element('settle-customer').value = '2';
  view.browser.loadCustomersDropdown();
  view.requests[0].respond(200, { customers: [{ id: 1 }, { id: 2 }] });
  assert.equal(view.element('customer-select').value, '2');
  assert.equal(view.element('settle-customer').value, '2');
  assert.equal(view.element('walkin-name-group').style.display, 'none');
});
