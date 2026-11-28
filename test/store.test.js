var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var test = require('node:test');
var vm = require('node:vm');

test('an interrupted store write preserves the last complete snapshot', function () {
  var target = 'fixture-store.json';
  var original = '{"orders":[{"id":1}]}';
  var files = new Map([[target, original]]);
  var failWrite = true;
  var failRename = true;
  var virtualFs = {
    writeFileSync: function (file, data) {
      files.set(file, failWrite ? data.slice(0, 5) : data);
      if (failWrite) throw new Error('Disk write interrupted');
    },
    renameSync: function (source, destination) {
      if (failRename) throw Object.assign(new Error('Snapshot replacement failed'), { code: 'EEXIST' });
      files.set(destination, files.get(source));
      files.delete(source);
    },
    rmSync: function (file) { files.delete(file); }
  };
  var store = {};
  var source = fs.readFileSync(path.join(__dirname, '../lib/store.js'), 'utf8');
  vm.runInNewContext(source, {
    __dirname: 'fixture', exports: store,
    require: function (name) {
      if (name === 'fs') return virtualFs;
      if (name === 'path') return { join: function () { return target; } };
      return require(name);
    }
  });

  assert.throws(function () { store.write({ orders: [{ id: 2 }] }); }, /Disk write interrupted/);
  assert.deepEqual(Array.from(files), [[target, original]]);

  failWrite = false;
  assert.throws(function () { store.write({ orders: [{ id: 2 }] }); }, /Snapshot replacement failed/);
  assert.deepEqual(Array.from(files), [[target, original]]);

  failRename = false;
  store.write({ orders: [{ id: 2 }] });
  assert.deepEqual(Array.from(files.keys()), [target]);
  assert.deepEqual(JSON.parse(files.get(target)).orders, [{ id: 2 }]);
});
