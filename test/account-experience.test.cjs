const { test } = require('node:test');
const assert = require('node:assert/strict');
const { describe } = require('../src/account-status.js');
const { activationSide, createAccountActivation } = require('../src/account-activation.cjs');
const { cleanSettings } = require('../src/core.cjs');
const { switchAccount } = require('../src/accounts.cjs');
const { connectionFailure } = require('../src/connection.cjs');
const { translate } = require('../src/i18n.js');
const extra = 'account-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function settings() {
 const state = cleanSettings();
 state.accounts.push({ id: extra, service: 'whatsapp', name: 'Work', keepActive: true, permissions: true });
 return state;
}
test('status distinguishes panel, background, paused, loading, error and offline without claiming logged-in connectivity', () => {
 const state = settings(), account = state.accounts[2];
 state.statuses = { [extra]: { state: 'ready' } };
 assert.equal(describe(account, state).kind, 'background');
 assert.match(describe(account, state).detail, /Web dimuat/);
 switchAccount(state, 'left', extra); assert.equal(describe(account, state).kind, 'panel');
 state.statuses[extra] = { state: 'loading' }; assert.equal(describe(account, state).kind, 'loading');
 state.statuses[extra] = { state: 'error', message: 'Failure' }; assert.equal(describe(account, state).detail, 'Failure');
 state.networkOnline = false; assert.equal(describe(account, state).detail, 'Tidak ada koneksi internet.');
 switchAccount(state, 'left', 'whatsapp'); account.keepActive = false;
 assert.equal(describe(account, state).kind, 'paused');
});
test('two accounts of the same service remember their own panel, including after save/restart', () => {
 const state = settings();
 switchAccount(state, 'left', extra);
 assert.equal(state.accounts[0].lastSide, 'left');
 switchAccount(state, 'right', extra); // Swaps the currently visible accounts.
 assert.equal(state.accounts[2].lastSide, 'right');
 assert.equal(state.accounts[1].lastSide, 'left');
 switchAccount(state, 'right', 'whatsapp');
 const restored = cleanSettings(JSON.parse(JSON.stringify(state)));
 assert.equal(activationSide(restored, extra), 'right');
 assert.equal(activationSide(restored, 'whatsapp'), 'right');
 assert.equal(activationSide(restored, 'missing'), null);
 assert.equal(cleanSettings({ accounts: [{ ...state.accounts[2], lastSide: '__proto__' }] }).accounts[0].lastSide, undefined);
});
test('notification activation waits for unlock and drops a removed account', async () => {
 const state = settings(); let locked = true, revealed = 0; const activated = [];
 const router = createAccountActivation({ settings: state, locked: () => locked, reveal: () => revealed++, activate: async (...args) => activated.push(args) });
 await router.request(extra); assert.equal(revealed, 1); assert.deepEqual(activated, []);
 await router.resume(); assert.deepEqual(activated, []);
 locked = false; await router.resume(); assert.deepEqual(activated, [[extra, 'right']]);
 locked = true; await router.request(extra); state.accounts.pop(); locked = false; await router.resume();
 assert.equal(activated.length, 1);
});
test('visible account notification keeps its panel; latest locked request wins', async () => {
 const state = settings(); let locked = true; const activated = [];
 const router = createAccountActivation({ settings: state, locked: () => locked, reveal() {}, activate: async (...args) => activated.push(args) });
 await router.request(extra); await router.request('whatsapp'); locked = false; await router.resume();
 assert.deepEqual(activated, [['whatsapp', 'left']]);
});
test('connection errors have actionable translations without weakening TLS', () => {
 for (const code of [-106, -105, -118, -7, -202, -2]) {
  const text = connectionFailure(code);
  assert.notEqual(translate('en', text), text);
 }
 assert.match(connectionFailure(-202), /Sertifikat/);
 assert.match(connectionFailure(-2, false), /internet/);
});
