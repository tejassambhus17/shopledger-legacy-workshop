var express = require('express');
var timingSafeEqual = require('node:crypto').timingSafeEqual;
var config = require('../config');
var store = require('../lib/store');
var reports = require('../lib/reports');
var orders = require('../lib/orders');
var pricing = require('../lib/pricing');
var coupons = require('../lib/coupons');

var router = express.Router();

router.get('/reports/dashboard', function (req, res) {
  var db = store.read();
  res.json({
    shop: config.shop,
    summary: reports.getDashboardSummary(db),
    recentAudit: (db.auditLog || []).slice(0, 12)
  });
});

router.get('/reports/gst-reconciliation', function (req, res) {
  var db = store.read();
  res.json(reports.getGstReconciliation(db));
});

// Cart live preview calculation for the POS drawer
router.post('/pricing/preview', function (req, res) {
  var db = store.read();
  var body = req.body || {};
  var resolved = orders.resolveItems(db.products, body.items == null ? [] : body.items);
  if (resolved.error) return res.status(400).json({ error: resolved.error });

  var sub = pricing.subtotal(resolved.items);
  var code = coupons.normalizeCode(body.coupon);
  var couponStatus = coupons.validate(code, sub);
  var totals = pricing.computeTotals(resolved.items, couponStatus.valid ? code : '');

  res.json({
    totals: totals,
    couponStatus: couponStatus
  });
});

router.get('/admin/export', function (req, res) {
  var match = /^Bearer +(\S+)$/i.exec(req.get('Authorization') || '');
  if (!config.adminKey || !match) return res.sendStatus(403);
  var expected = Buffer.from(config.adminKey);
  var provided = Buffer.from(match[1]);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return res.sendStatus(403);
  }
  res.set('Cache-Control', 'no-store');
  res.json(store.read());
});

module.exports = router;
