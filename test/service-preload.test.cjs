const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../src/service-preload.cjs'), 'utf8');
function fixture(origin) {
 const sent = [], listeners = new Map();
 class Notification {
  static permission = 'granted';
  static requestPermission() { return Promise.resolve('granted'); }
  constructor(title, options) { this.title = title; this.options = options; this.listeners = new Map(); }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  close() { this.closed = true; }
 }
 class ServiceWorkerRegistration { showNotification() {} }
 const window = { Notification, addEventListener: (name, fn) => listeners.set(name, fn) };
 window.postMessage = (data, target) => { assert.equal(target, origin); listeners.get('message')({ source: window, origin, data }); };
 const context = vm.createContext({ window, location: { origin, protocol: 'https:' }, ServiceWorkerRegistration,
  require: name => { assert.equal(name, 'electron'); return {
   ipcRenderer: { send: (...args) => sent.push(args) },
   contextBridge: { executeInMainWorld: ({ func }) => vm.runInContext('(' + func.toString() + ')()', context) }
  }; }
 });
 vm.runInContext(source, context);
 return { window, Notification, ServiceWorkerRegistration, sent, listeners };
}
test('notification click routing preserves the native constructor, options and service click handler', async () => {
 const f = fixture('https://web.whatsapp.com');
 const options = { body: 'Private message', tag: 'thread-1', silent: true };
 const notification = new f.window.Notification('Contact', options);
 assert(notification instanceof f.Notification); assert.equal(notification.options, options);
 assert.equal(f.window.Notification.permission, 'granted');
 assert.equal(await f.window.Notification.requestPermission(), 'granted');
 let clicked = false; notification.onclick = () => { clicked = true; };
 notification.listeners.get('click')({ isTrusted: false }); assert.deepEqual(f.sent, []);
 notification.listeners.get('click')({ isTrusted: true }); notification.onclick();
 assert(clicked); assert.deepEqual(f.sent, [['service:activate']]);
 assert(!JSON.stringify(f.sent).includes('Private message'));
 notification.close(); assert(notification.closed);
});
test('frame messages do not route notifications and only Telegram disables persistent notifications', () => {
 const whatsapp = fixture('https://web.whatsapp.com');
 whatsapp.listeners.get('message')({ source: {}, origin: 'https://web.whatsapp.com', data: 'duochat:notification-click' });
 assert.deepEqual(whatsapp.sent, []);
 assert.equal(typeof whatsapp.ServiceWorkerRegistration.prototype.showNotification, 'function');
 const telegram = fixture('https://web.telegram.org');
 assert.equal(telegram.ServiceWorkerRegistration.prototype.showNotification, undefined);
});
