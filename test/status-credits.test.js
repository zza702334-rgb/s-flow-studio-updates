'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const accounts = require('../src/core/accounts');
const browser = require('../src/core/browser');

test('accountTotals: kul credits sirf jama hai, active count sahi', () => {
  const list = [
    { id: 'a', credits: 50 },
    { id: 'b', credits: 30 },
    { id: 'c', credits: 0 },
  ];
  const totals = accounts.accountTotals(list, new Set(['a', 'c']));
  assert.equal(totals.totalCredits, 80);
  assert.equal(totals.accountCount, 3);
  assert.equal(totals.activeCount, 2);
  assert.deepEqual(accounts.accountTotals([], []),
    { totalCredits: 0, accountCount: 0, activeCount: 0 });
});

test('adjustCredits kam hon to lastCreditUseDate lagti hai, barhne par nahi', () => {
  const now = new Date(2026, 11, 25, 10, 0);
  const { accounts: list, account } = accounts.addAccount([], { now });
  assert.equal(account.lastCreditUseDate, null);
  const used = accounts.adjustCredits(list, account.id, -10, { now });
  assert.equal(used[0].credits, 40);
  assert.equal(used[0].lastCreditUseDate, '2026-12-25');
  const topped = accounts.adjustCredits(used, account.id, 10,
    { now: new Date(2026, 11, 26) });
  assert.equal(topped[0].lastCreditUseDate, '2026-12-25');
});

test('markCreditUse: date note hoti hai, credits nahi badalte', () => {
  const { accounts: list, account } = accounts.addAccount([]);
  const marked = accounts.markCreditUse(list, account.id,
    { now: new Date(2026, 11, 25) });
  assert.equal(marked[0].credits, 50);
  assert.equal(marked[0].lastCreditUseDate, '2026-12-25');
  assert.throws(() => accounts.markCreditUse(list, 'nope'), /nahi mila/);
});

test('expectedRefreshDate: use ke agla din, mahina/saal paar bhi sahi', () => {
  assert.equal(accounts.expectedRefreshDate({ lastCreditUseDate: '2026-12-25' }),
    '2026-12-26');
  assert.equal(accounts.expectedRefreshDate({ lastCreditUseDate: '2026-12-31' }),
    '2027-01-01');
  assert.equal(accounts.expectedRefreshDate({ lastCreditUseDate: null }), null);
  assert.equal(accounts.expectedRefreshDate({}), null);
  assert.equal(accounts.expectedRefreshDate(null), null);
});

test('lastCreditUseDate save/load roundtrip mein rehti hai, ghalat date null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow-status-'));
  const file = path.join(dir, 'accounts.json');
  const { accounts: list, account } = accounts.addAccount([]);
  const marked = accounts.markCreditUse(list, account.id,
    { now: new Date(2026, 11, 25) });
  accounts.saveAccounts(file, marked);
  const loaded = accounts.loadAccounts(file);
  assert.equal(loaded[0].lastCreditUseDate, '2026-12-25');
  // purani 0.1.0 file (bina is field ke) bhi theek load hoti hai
  fs.writeFileSync(file, JSON.stringify([
    { id: 'old', name: 'Purana', credits: 42, lastResetDate: '2026-12-25', createdAt: 'x' },
    { id: 'bad', name: 'Ghalat', credits: 1, lastCreditUseDate: 'kal' },
  ]), 'utf8');
  const legacy = accounts.loadAccounts(file);
  assert.equal(legacy[0].credits, 42);
  assert.equal(legacy[0].lastCreditUseDate, null);
  assert.equal(legacy[1].lastCreditUseDate, null);
});

test('aadhi raat countdown: hisaab aur Roman Urdu format', () => {
  const now = new Date(2026, 11, 25, 18, 30, 0);
  assert.equal(accounts.msUntilLocalMidnight(now), 5.5 * 60 * 60 * 1000);
  assert.equal(accounts.formatCountdown(5.5 * 60 * 60 * 1000), '5 ghante 30 minute');
  assert.equal(accounts.formatCountdown(45 * 60 * 1000), '45 minute');
  assert.equal(accounts.formatCountdown(2 * 60 * 60 * 1000), '2 ghante');
  assert.equal(accounts.nextLocalMidnight(now).getDate(), 26);
});

test('commandLinesIncludeProfile: asal Chrome line pehchanti hai, dusra profile nahi', () => {
  const lines = [
    '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" '
      + '--user-data-dir="C:\\Users\\Zafar\\AppData\\Roaming\\S Flow Studio\\profiles\\abc-1" '
      + 'https://flow.google.com/?pli=1',
    '"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe" --type=renderer',
  ].join('\r\n');
  assert.equal(browser.commandLinesIncludeProfile(
    lines, 'C:\\Users\\Zafar\\AppData\\Roaming\\S Flow Studio\\profiles\\abc-1'), true);
  // case aur slash ka farq nahi rokta
  assert.equal(browser.commandLinesIncludeProfile(
    lines, 'c:/users/zafar/appdata/roaming/s flow studio/profiles/abc-1'), true);
  assert.equal(browser.commandLinesIncludeProfile(
    lines, 'C:\\Users\\Zafar\\AppData\\Roaming\\S Flow Studio\\profiles\\dusra'), false);
  assert.equal(browser.commandLinesIncludeProfile('', 'C:\\x'), false);
  assert.equal(browser.commandLinesIncludeProfile(lines, ''), false);
});

test('processListCommand: Windows par PowerShell CIM, wmic nahi', () => {
  const win = browser.processListCommand('win32');
  assert.equal(win.command, 'powershell.exe');
  assert.match(win.args.join(' '), /Get-CimInstance Win32_Process/);
  assert.match(win.args.join(' '), /chrome\.exe/);
  assert.match(win.args.join(' '), /msedge\.exe/);
  assert.doesNotMatch(win.args.join(' '), /wmic/i);
});

test('detectRunningProfiles: mock process list se running ids', async () => {
  const execImpl = (command, args, opts, cb) => {
    cb(null, 'chrome.exe --user-data-dir="C:\\profiles\\a1" https://flow.google.com/\n');
  };
  const result = await browser.detectRunningProfiles(
    { a1: 'C:\\profiles\\a1', b2: 'C:\\profiles\\b2' },
    { platform: 'win32', execFileImpl: execImpl },
  );
  assert.equal(result.ok, true);
  assert.deepEqual([...result.runningIds], ['a1']);
});

test('detectRunningProfiles: check fail ho to ok=false, jhooti active nahi', async () => {
  const execImpl = (command, args, opts, cb) => cb(new Error('powershell nahi mila'), '');
  const result = await browser.detectRunningProfiles(
    { a1: 'C:\\profiles\\a1' },
    { platform: 'win32', execFileImpl: execImpl },
  );
  assert.equal(result.ok, false);
  assert.equal(result.runningIds.size, 0);
});

test('hasSavedLogin: sirf file maujoodgi, khaali file login nahi', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow-login-'));
  assert.equal(browser.hasSavedLogin(dir), false);
  const network = path.join(dir, 'Default', 'Network');
  fs.mkdirSync(network, { recursive: true });
  fs.writeFileSync(path.join(network, 'Cookies'), '');
  assert.equal(browser.hasSavedLogin(dir), false);
  fs.writeFileSync(path.join(network, 'Cookies'), 'x');
  assert.equal(browser.hasSavedLogin(dir), true);
});
