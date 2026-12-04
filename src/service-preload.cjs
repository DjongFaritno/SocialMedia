const { contextBridge, ipcRenderer } = require('electron');

// Only the trusted local recovery document gets a retry button. No IPC API is
// exposed to service pages; the main process rechecks the sender and document.
if (location.protocol === 'file:') {
 window.addEventListener('DOMContentLoaded', async () => {
  const status = await ipcRenderer.invoke('service:failure');
  if (!status) return;
  document.querySelector('#failure-message').textContent = status.message;
  document.querySelector('#account-name').textContent = status.name;
  document.querySelector('#retry').addEventListener('click', () => ipcRenderer.send('service:retry'));
 });
} else if (location.protocol === 'https:') {
 // This narrow message has the same purpose as window.focus(). It carries no
 // account ID, URL, or message text: identity is derived from webContents.
 window.addEventListener('message', event => {
  if (event.source === window && event.origin === location.origin && event.data === 'duochat:notification-click') ipcRenderer.send('service:activate');
 });
 contextBridge.executeInMainWorld({ func: () => {
  if (location.origin === 'https://web.telegram.org' && typeof ServiceWorkerRegistration !== 'undefined') Reflect.deleteProperty(ServiceWorkerRegistration.prototype, 'showNotification');
  const Original = window.Notification;
  if (typeof Original !== 'function') return;
  window.Notification = new Proxy(Original, {
   construct(target, args, newTarget) {
    const notification = Reflect.construct(target, args, newTarget);
    notification.addEventListener('click', event => {
     if (event.isTrusted) window.postMessage('duochat:notification-click', location.origin);
    });
    return notification;
   }
  });
 } });
}
