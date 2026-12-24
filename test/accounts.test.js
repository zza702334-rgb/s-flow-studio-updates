'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const accounts = require('../src/core/accounts');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sflow-accounts-'));
}

test('createAccount: default naam, 50 credits, aaj ki reset date', () => {
  const now = new Date(2026, 11, 24, 10, 30); // local 2026-12-24
  const a = accounts.createAccount([], { now });
  assert.equal(a.name, 'Account 01');
  assert.equal(a.credits, 50);
  assert.equal(a.lastResetDate, '2026-12-24');
  assert.ok(a.id);
  assert.equal(a.createdAt, now.toISOString());
});

test('default naam khaali number leta hai, takrata nahi', () => {
  const list = [{ name: 'Account 01' }, { name: 'Account 03' }, { name: 'Mera Flow' }];
  assert.equal(accounts.nextDefaultName(list), 'Account 02');
});

test('addAccount: list barhti hai, asal list change nahi hoti', () => {
  const { accounts: next, account } = accounts.addAccount([]);
  assert.equal(next.length, 1);
  assert.equal(next[0].id, account.id);
});

test('addAccount: 24 ki limit par Roman Urdu error', () => {
  const full = Array.from({ length: 24 }, (_, i) => ({ id: `id-${i}`, name: `A${i}` }));
  assert.throws(() => accounts.addAccount(full), /Zyada se zyada 24 accounts/);
});

test('renameAccount: naam badalta hai, khaali naam reject', () => {
  const { accounts: list, account } = accounts.addAccount([]);
  const renamed = accounts.renameAccount(list, account.id, '  Flow Main  ');
  assert.equal(renamed[0].name, 'Flow Main');
  assert.throws(() => accounts.renameAccount(list, account.id, '   '), /khaali nahi/);
  assert.throws(() => accounts.renameAccount(list, 'nope', 'X'), /nahi mila/);
});

test('deleteAccount: sirf wahi account hat-ta hai', () => {
  let list = accounts.addAccount([]).accounts;
  list = accounts.addAccount(list).accounts;
  const next = accounts.deleteAccount(list, list[0].id);
  assert.equal(next.length, 1);
  assert.equal(next[0].name, 'Account 02');
});

test('adjustCredits: +/- aur 0..999 clamp', () => {
  const { accounts: list, account } = accounts.addAccount([]);
  let next = accounts.adjustCredits(list, account.id, -1);
  assert.equal(next[0].credits, 49);
  next = accounts.adjustCredits(next, account.id, -9999);
  assert.equal(next[0].credits, 0);
  next = accounts.adjustCredits(next, account.id, 5000);
  assert.equal(next[0].credits, 999);
  assert.throws(() => accounts.adjustCredits(list, account.id, 0), /sahi number/);
});

test('daily reset: date badle to credits wapas 50, wahi date ho to nahi', () => {
  const list = [
    { id: 'a', name: 'A', credits: 7, lastResetDate: '2026-12-23', createdAt: 'x' },
    { id: 'b', name: 'B', credits: 12, lastResetDate: '2026-12-24', createdAt: 'x' },
  ];
  const { accounts: next, changed } = accounts.applyDailyReset(list, '2026-12-24');
  assert.equal(changed, true);
  assert.equal(next[0].credits, 50);
  assert.equal(next[0].lastResetDate, '2026-12-24');
  assert.equal(next[1].credits, 12);

  const again = accounts.applyDailyReset(next, '2026-12-24');
  assert.equal(again.changed, false);
});

test('localDateString: local date, zero-padded', () => {
  assert.equal(accounts.localDateString(new Date(2026, 0, 5)), '2026-01-05');
});

test('save/load roundtrip atomic file ke saath', () => {
  const file = path.join(tmpDir(), 'accounts.json');
  const { accounts: list } = accounts.addAccount([]);
  accounts.saveAccounts(file, list);
  const loaded = accounts.loadAccounts(file);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].name, 'Account 01');
  assert.equal(loaded[0].credits, 50);
  // temp file peeche nahi rehni chahiye
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['accounts.json']);
});

test('loadAccounts: file na ho to khaali list', () => {
  assert.deepEqual(accounts.loadAccounts(path.join(tmpDir(), 'nahi-hai.json')), []);
});

test('loadAccounts: corrupt file par .bak backup + khaali list, crash nahi', () => {
  const file = path.join(tmpDir(), 'accounts.json');
  fs.writeFileSync(file, '{ ye json nahi hai !!!', 'utf8');
  const loaded = accounts.loadAccounts(file);
  assert.deepEqual(loaded, []);
  assert.equal(fs.readFileSync(`${file}.bak`, 'utf8'), '{ ye json nahi hai !!!');
});

test('loadAccounts: ghalat shape (object) bhi corruption mana jata hai', () => {
  const file = path.join(tmpDir(), 'accounts.json');
  fs.writeFileSync(file, JSON.stringify({ accounts: [] }), 'utf8');
  assert.deepEqual(accounts.loadAccounts(file), []);
  assert.ok(fs.existsSync(`${file}.bak`));
});

test('loadAccounts: kharab entries skip, credits clamp, duplicate id skip', () => {
  const file = path.join(tmpDir(), 'accounts.json');
  fs.writeFileSync(file, JSON.stringify([
    { id: 'a', name: 'Theek', credits: 5000, lastResetDate: '2026-12-24', createdAt: 'x' },
    { id: 'a', name: 'Duplicate', credits: 10, lastResetDate: '2026-12-24', createdAt: 'x' },
    { name: 'Id nahi', credits: 10 },
    'bakwas',
    { id: 'b', credits: -5, lastResetDate: 'ghalat' },
  ]), 'utf8');
  const loaded = accounts.loadAccounts(file);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].credits, 999);
  assert.equal(loaded[1].credits, 0);
  assert.match(loaded[1].lastResetDate, /^\d{4}-\d{2}-\d{2}$/);
});
