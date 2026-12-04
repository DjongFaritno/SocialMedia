const { app, BrowserWindow, WebContentsView, ipcMain, dialog, shell, Menu, session, nativeTheme, systemPreferences, nativeImage, net, webContents, powerMonitor } = require('electron');
const { createAccountActivation } = require('./account-activation.cjs');
const { connectionFailure } = require('./connection.cjs');
const { createVideoFullscreen, isWindowFullscreen, setWindowFullscreen } = require('./video-fullscreen.cjs');
const { overlayPresentation } = require('./presentation.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SERVICES, trusted, ratio, layout, cleanSettings, browserUserAgent } = require('./core.cjs');
const { servicePermitted, nativeMediaGate } = require('./permissions.cjs');
const { randomUUID } = require('node:crypto');
const { MAX_ACCOUNTS, partition, switchAccount, liveAccounts } = require('./accounts.cjs');
const { navigationAllowed, protectNavigation } = require('./navigation.cjs');
const { createUpdates } = require('./updates.cjs');
const { createPrivacy, defaults: privacyDefaults } = require('./privacy.cjs');
const { createBiometrics, createStartupUnlock } = require('./biometrics.cjs');
const { cleanBlurPreferences, accountBlur, blurSupport, attachBlur } = require('./blur.cjs');
const blurControllers = new Map(), blurStatuses = {};
let updates, privacy, idleTimer, biometrics, biometricStartupError, accountActivation;
const lastServiceURLs = new Map();
const privacyHiddenChildren = new Set();
const mediaGate = nativeMediaGate(process.platform, systemPreferences);
const dialogSmoke = process.argv.includes('--smoke-dialogs');
const experienceSmoke = process.argv.includes('--smoke-accounts');
const fullscreenSmoke = process.argv.includes('--smoke-fullscreen');
const smoke = process.argv.includes('--smoke') || dialogSmoke || fullscreenSmoke || experienceSmoke;
if (smoke) app.setPath('userData', fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'duochat-smoke-')));
let win, aboutWindow, overlay, settings, settingsPath, saveTimer;
const { translate } = require('./i18n.js');
const t = (message, values) => translate(settings?.language, message, values);
let overlayMode = null, overlayReturnFocus, pickerAnchor;
function pickingAccount() { return overlayMode === "pick-left" || overlayMode === "pick-right"; }
const configuredSessions = new Set(), childWindows = new Map();
// Use the same profile lock on every launch; never create a second pair of chats.
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
let pendingFocus = false;
function focusExistingWindow() {
  if (!win || win.isDestroyed()) { pendingFocus = true; return; }
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
  if (aboutWindow && !aboutWindow.isDestroyed()) aboutWindow.focus();
  pendingFocus = false;
}
app.on('second-instance', focusExistingWindow);
let fullscreenHeaderVisible = false, videoFullscreen;
const views = {}, statuses = {};
// Small window icon, decoded once and shared by main/About windows.
const windowIcon = primaryInstance ? nativeImage.createFromPath(path.join(__dirname, 'assets', 'duochat-window-icon.png')) : null;
const authorWebsite = 'https://djongfaritno.github.io/';
const aboutURL = pathToFileURL(path.join(__dirname, 'about.html')).href;
const overlayURL = pathToFileURL(path.join(__dirname, 'overlay.html')).href;
const uiURL = pathToFileURL(path.join(__dirname, 'index.html')).href;
function save() { clearTimeout(saveTimer); fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), { mode: 0o600 }); }
function queueSave() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 250); }
function state() {
  const fullscreen = isWindowFullscreen(win);
  return { ...settings, blurSupport: blurSupport(), blurStatuses, privacy: privacy ? { ...privacy.snapshot(), ...biometrics.snapshot(), biometricStartupError } : undefined, updates: updates?.snapshot(), statuses, networkOnline: net.isOnline(), fullscreen, effectiveTheme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light', headerHidden: fullscreen ? !fullscreenHeaderVisible : settings.hideHeader };
}
function send() { if (win && !win.isDestroyed()) win.webContents.send('state', { ...state(), overlayMode }); if (overlay && !overlay.webContents.isDestroyed()) overlay.webContents.send('state', { ...state(), overlayMode }); }
function updateColors() {
  const dark = nativeTheme.shouldUseDarkColors;
  win.setBackgroundColor(dark ? '#161e1b' : '#edf2f1');
  for (const view of Object.values(views)) view.setBackgroundColor(dark ? '#1c2622' : '#ffffff');
  if (overlay) overlay.setBackgroundColor(overlayPresentation(overlayMode, process.platform, dark).background);
  send();
}
function buildMenu() {
 Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'DuoChat', submenu: [{ label: 'Language / Bahasa', submenu: [{label:'Bahasa Indonesia',type:'radio',checked:settings.language==='id',click:()=>setLanguage('id')},{label:'English',type:'radio',checked:settings.language==='en',click:()=>setLanguage('en')}] }, { label: 'About DuoChat', click: showAbout }, { label: t('Tambah akun…'), click: () => showOverlay('add') }, { label: t('Kelola akun…'), click: () => showOverlay('manage') }, { label: t('Privasi…'), click: () => showOverlay('privacy') }, { label: t('Atur blur semua panel…'), click: () => showOverlay('blur') }, { label: t('Kunci DuoChat'), accelerator: 'CommandOrControl+Shift+L', click: lockOrSetup }, { label: t('Cek pembaruan…'), click: () => void updates.check(true) }, { type: 'separator' }, { label: t('Periksa pembaruan otomatis'), type: 'checkbox', checked: settings.autoCheckUpdates, click: item => updates.preference('autoCheckUpdates', item.checked) }, { label: t('Unduh pembaruan otomatis'), type: 'checkbox', checked: settings.autoDownloadUpdates, enabled: updates.snapshot().mode === 'native', click: item => updates.preference('autoDownloadUpdates', item.checked) }, { type: 'separator' }, { role: 'quit', label: t('Keluar') }] }, { label: 'Edit', submenu: [{ role: 'undo', label:t('Urungkan') }, { role: 'redo', label:t('Ulangi') }, { type: 'separator' }, { role: 'cut', label:t('Potong') }, { role: 'copy', label:t('Salin') }, { role: 'paste', label:t('Tempel') }, { role: 'selectAll', label:t('Pilih semua') }] }, { label: t('Jendela'), submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { label: t('Layar penuh (F11)'), click: () => windowAction('fullscreen') }, { label: t('Tampilkan/sembunyikan header (Ctrl+Shift+H)'), click: () => windowAction('header') }] }]));
}
function setLanguage(value) {
 if (!['id','en'].includes(value)) return {ok:false};
 const previous = settings.language; settings.language = value;
 try { save(); } catch { settings.language = previous; return {ok:false}; }
 biometricStartupError = undefined; buildMenu(); send();
 for(const view of Object.values(views)) {
  const local = ['offline.html','offline-en.html'].map(name=>pathToFileURL(path.join(__dirname,name)).href);
  if(local.includes(view.webContents.getURL()))void view.webContents.loadFile(path.join(__dirname,settings.language==='en'?'offline-en.html':'offline.html')).catch(()=>{});
 }
 if (aboutWindow && !aboutWindow.isDestroyed()) aboutWindow.webContents.send('state',{language:settings.language});
 return {ok:true};
}
function setTheme(value) {
  if (!['auto', 'light', 'dark'].includes(value)) return;
  settings.theme = value;
  nativeTheme.themeSource = value === 'auto' ? 'system' : value;
  updateColors(); queueSave();
}
function updatePresentation() {
  if (!state().headerHidden && overlayMode === "rail") showOverlay(null);
  win.setMenuBarVisibility(!state().headerHidden);
  arrange();
  // Hiding the native menu changes content height without a resize event.
  setTimeout(() => { if (win && !win.isDestroyed()) arrange(); }, 100);
}
function showAbout() {
  if (privacy?.snapshot().locked) return;
  if (aboutWindow && !aboutWindow.isDestroyed()) { aboutWindow.focus(); return; }
  aboutWindow = new BrowserWindow({
    icon: windowIcon, width: 480, height: 460, resizable: false, closable: true, title: 'About DuoChat', parent: win, modal: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c2622' : '#fafcfb',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  aboutWindow.setMenu(null);
  aboutWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  aboutWindow.webContents.on('will-navigate', event => event.preventDefault());
  aboutWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); aboutWindow.close(); }
  });
  aboutWindow.on('closed', () => { aboutWindow = null; });
  void aboutWindow.loadFile(path.join(__dirname, 'about.html'));
}
function ownAbout(event) {
  return aboutWindow && event.sender === aboutWindow.webContents && event.senderFrame?.url === aboutURL;
}
function windowAction(action) {
  if (privacy?.snapshot().locked && action !== 'fullscreen') return;
  if (action === 'about') showAbout();
  if (action === 'fullscreen') {
    if (videoFullscreen?.id) videoFullscreen.exit();
    else { setWindowFullscreen(win, !isWindowFullscreen(win)); fullscreenHeaderVisible = false; updatePresentation(); }
  }
  if (action === 'header') {
    if (isWindowFullscreen(win)) fullscreenHeaderVisible = !fullscreenHeaderVisible;
    else settings.hideHeader = !settings.hideHeader;
    updatePresentation();
  }
}
function shortcuts(contents) {
  contents.on('before-mouse-event', (_event,input)=>{
    if (!pickingAccount() || contents===overlay?.webContents || input.type!=='mouseDown') return;
    if (contents===win.webContents && pickerAnchor && input.x>=pickerAnchor.x && input.x<=pickerAnchor.x+pickerAnchor.width && input.y>=pickerAnchor.y && input.y<=pickerAnchor.y+pickerAnchor.height) return;
    showOverlay(null);
  });

  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    const key = input.key.toLowerCase();
    if ((input.control || input.meta) && input.shift && key === 'l') { event.preventDefault(); lockOrSetup(); return; }
    if (key === 'escape' && overlayMode) { event.preventDefault(); showOverlay(null); return; }
    if (key === 'escape' && videoFullscreen?.id) { event.preventDefault(); videoFullscreen.exit(); return; }
    if (key === 'f11') { event.preventDefault(); windowAction('fullscreen'); }
    else if ((input.control || input.meta) && input.shift && key === 'h') { event.preventDefault(); windowAction('header'); }
    else if (key === 'escape' && isWindowFullscreen(win)) { event.preventDefault(); windowAction('fullscreen'); }
  });
}
function arrange() {
  if (videoFullscreen?.id && (!Object.values(settings.slots).includes(videoFullscreen.id) || accountConcealed(videoFullscreen.id) || overlayMode)) videoFullscreen.exit();
  const [width, height] = win.getContentSize();
  const bounds = layout(width, height, settings.ratio, state().headerHidden);
  const presentation = overlayPresentation(overlayMode, process.platform, nativeTheme.shouldUseDarkColors);
  for (const [id, view] of Object.entries(views)) {
    const side = Object.entries(settings.slots).find(([, accountId]) => accountId === id)?.[0];
    view.setVisible(Boolean(side) && !privacy.concealed(side) && !presentation.hideServices && (!videoFullscreen?.id || videoFullscreen.id === id));
    if (side) view.setBounds(videoFullscreen?.id === id ? { x: 0, y: 0, width, height } : bounds[side === 'left' ? 'whatsapp' : 'telegram']);
  }
  if (overlay) {
    overlay.setBackgroundColor(presentation.background);
    overlay.setBounds(pickingAccount() ? accountPickerBounds(width,height) : overlayMode === 'rail' ? { x: 0, y: state().headerHidden ? 0 : 80, width: 88, height: Math.max(1, height - 40 - (state().headerHidden ? 0 : 80)) } : { x: 0, y: 0, width, height });
  }
  if (!win.isMaximized() && !isWindowFullscreen(win)) { const [w, h] = win.getSize(); settings.width = w; settings.height = h; }
  queueSave(); send();
}
async function external(url, accountId) {
  if (privacy?.snapshot().locked || (accountId && accountConcealed(accountId))) return;
  let parsed; try { parsed = new URL(url); } catch { return; }
  if (!['https:', 'http:'].includes(parsed.protocol)) return;
  const result = await dialog.showMessageBox(win, { type: 'question', message: t('Buka tautan di browser?'), detail: parsed.href, buttons: [t('Batal'), t('Buka browser')], defaultId: 0, cancelId: 0 });
  if (result.response === 1 && !privacy.snapshot().locked && !(accountId && accountConcealed(accountId))) await shell.openExternal(parsed.href);
}
function accountById(id) { return settings.accounts.find(item => item.id === id); }
function accountConcealed(id) {
  const side = Object.entries(settings.slots).find(([, accountId]) => accountId === id)?.[0];
  return privacy?.snapshot().locked || Boolean(side && privacy.concealed(side));
}
function lockOrSetup() {
  if (!privacy.snapshot().configured) showOverlay('privacy');
  else privacy.lock();
}
function privacyChanged() {
  if (!win || win.isDestroyed() || !overlay) return;
  const locked = privacy.snapshot().locked;
  if (locked && aboutWindow && !aboutWindow.isDestroyed()) aboutWindow.close();
  for (const [id, children] of childWindows) for (const child of children) {
    if (child.isDestroyed()) { privacyHiddenChildren.delete(child); continue; }
    if (accountConcealed(id)) {
      if (child.isVisible()) privacyHiddenChildren.add(child);
      child.hide();
    } else if (privacyHiddenChildren.delete(child)) child.show();
  }
  if (locked) showOverlay('lock');
  else if (overlayMode === 'lock') showOverlay(null);
  else arrange();
  if (!locked) void accountActivation?.resume();
}
function protect(contents, account) {
  const service = account.service;
  const blurController = attachBlur(contents, service, () => accountBlur(settings, account.id), value => {
    if (views[account.id]?.webContents === contents) { blurStatuses[account.id] = value; send(); }
  });
  blurControllers.set(contents.id, blurController);
  contents.once('destroyed', () => blurControllers.delete(contents.id));
  protectNavigation(contents, {
    service, external: url => external(url, account.id), canOpen: () => !accountConcealed(account.id),
    onBlocked: (_url, kind) => {
      // Opening an ordinary external link leaves the loaded service usable.
      if (kind !== 'redirect' && statuses[account.id]?.state !== 'loading') return;
      if (views[account.id]?.webContents === contents) {
        statuses[account.id] = { state: 'error', message: 'Pengalihan layanan diblokir. Coba Muat ulang atau buka layanan di browser.' }; send();
      }
    },
    popupPreferences: () => ({ width: 760, height: 680, autoHideMenuBar: true, webPreferences: { ...(service === 'telegram' ? { preload: path.join(__dirname, 'telegram-preload.cjs') } : {}), partition: partition(account), nodeIntegration: false, contextIsolation: true, sandbox: true } }),
    onChild: child => {
      child.setMenu(null); protect(child.webContents, account); shortcuts(child.webContents);
      const children = childWindows.get(account.id) || new Set(); children.add(child); childWindows.set(account.id, children);
      child.on('show', () => { if (accountConcealed(account.id)) { privacyHiddenChildren.add(child); child.hide(); } });
      if (accountConcealed(account.id)) { privacyHiddenChildren.add(child); child.hide(); }
      child.on('closed', () => { children.delete(child); privacyHiddenChildren.delete(child); });
    }
  });
}
function addService(account) {
  const id = account.id, service = account.service;
  const ses = session.fromPartition(partition(account));
  ses.setUserAgent(app.userAgentFallback);
  if (!configuredSessions.has(id)) {
    configuredSessions.add(id);
    const permitted = (wc, permission, origin) => {
      const current = accountById(id);
      if (!current || !views[id] || wc?.isDestroyed() || accountConcealed(id)) return false;
      return servicePermitted(service, current.permissions, permission, origin, wc ? wc.getURL() : null);
    };
    ses.setPermissionCheckHandler((wc, permission, origin, details) => {
      if (!permitted(wc, permission, origin)) return false;
      if (permission === 'media' && details?.mediaType === 'audio') return mediaGate.check('microphone');
      if (permission === 'media' && details?.mediaType === 'video') return mediaGate.check('camera');
      return true;
    });
    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (!permitted(wc, permission, details.requestingUrl)) { callback(false); return; }
      if (permission !== 'media') { callback(true); return; }
      void mediaGate.requestTypes(details.mediaTypes || []).then(granted => callback(granted && permitted(wc, permission, details.requestingUrl))).catch(() => callback(false));
    });
    ses.on('will-download', (_event, item) => {
      if (!accountById(id) || !views[id] || accountConcealed(id)) { item.cancel(); return; }
      item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename())) });
    });
  }
  const view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'service-preload.cjs'), partition: partition(account), disableHtmlFullscreenWindowResize: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1c2622' : '#ffffff');
  view.setVisible(false);
  views[id] = view; win.contentView.addChildView(view);
  protect(view.webContents, account); shortcuts(view.webContents);
  videoFullscreen.attach(id, view.webContents);
  view.webContents.on('focus', () => {
    if (!Object.values(settings.slots).includes(id) && accountById(id)?.permissions && trusted(service, view.webContents.getURL())) void accountActivation.request(id);
  });
  const update = (value, message = '', values = {}) => { if (views[id] === view) { statuses[id] = { state: value, message, values }; send(); } };
  let showingErrorPage = false, loadTimer;
  const clearLoadTimer = () => { clearTimeout(loadTimer); loadTimer = undefined; };
  const serviceDocument = url => navigationAllowed(service, url) || (smoke && url.startsWith('data:text/html'));
  lastServiceURLs.set(id, SERVICES[service].url);
  const failure = (code, message = connectionFailure(code, net.isOnline())) => {
    clearLoadTimer();
    if (views[id] !== view || view.webContents.isDestroyed() || showingErrorPage) return;
    showingErrorPage = true; update('error', message);
    void view.webContents.loadFile(path.join(__dirname, settings.language === 'en' ? 'offline-en.html' : 'offline.html')).catch(() => {});
  };
  view.webContents.on('did-start-navigation', (_event, url, inPlace, mainFrame) => {
    if (!mainFrame || inPlace) return;
    clearLoadTimer();
    if (serviceDocument(url)) {
      showingErrorPage = false; update('loading');
      if (navigationAllowed(service, url)) lastServiceURLs.set(id, url);
      loadTimer = setTimeout(() => { view.webContents.stop(); failure(-118); }, 30000);
      loadTimer.unref();
    }
  });
  view.webContents.on('did-navigate', (_event, _url, responseCode) => { if (responseCode >= 400) failure(-2); });
  view.webContents.on('did-navigate-in-page', (_event, url, mainFrame) => {
    if (mainFrame && navigationAllowed(service, url)) lastServiceURLs.set(id, url);
  });
  view.webContents.on('did-finish-load', () => {
    clearLoadTimer();
    if (!showingErrorPage && statuses[id]?.state !== 'error' && serviceDocument(view.webContents.getURL())) update('ready');
  });
  view.webContents.on('did-fail-load', (_e, code, _description, _url, mainFrame) => {
    if (mainFrame && code !== -3) failure(code);
  });
  view.webContents.on('render-process-gone', () => { showingErrorPage = false; failure(-2, 'Halaman akun berhenti. Hubungkan ulang untuk membukanya kembali.'); });
  view.webContents.once('destroyed', clearLoadTimer);
  void view.webContents.loadURL(smoke ? `data:text/html,<h1>${SERVICES[service].name} smoke fixture</h1>` : SERVICES[service].url).catch(() => {});
}
function closeAccount(id) {
  lastServiceURLs.delete(id);
  if (videoFullscreen?.id === id) videoFullscreen.exit();
  for (const child of childWindows.get(id) || []) if (!child.isDestroyed()) child.destroy();
  childWindows.delete(id);
  const view = views[id]; delete views[id]; delete blurStatuses[id]; statuses[id] = { state: 'paused' };
  if (view) { blurControllers.delete(view.webContents.id); win.contentView.removeChildView(view); if (!view.webContents.isDestroyed()) view.webContents.close(); }
}
async function syncAccounts() {
  const live = new Set(liveAccounts(settings).map(item => item.id));
  for (const id of Object.keys(views)) if (!live.has(id)) closeAccount(id);
  for (const account of liveAccounts(settings)) if (!views[account.id]) addService(account);
  // Native child views cover the HTML shell. Keep our trusted overlay above them.
  if (overlay) win.contentView.addChildView(overlay);
  arrange();
  await refreshBlur();
}
function refreshBlur() { return Promise.allSettled([...blurControllers.values()].map(controller => controller.refresh())); }
function showOverlay(mode, focus = false) {
  if (mode === 'privacy') void biometrics.refresh().then(send);
  if (privacy.snapshot().locked) mode = 'lock';
  if (!['rail', 'add', 'manage', 'privacy', 'blur', 'lock', 'pick-left', 'pick-right', null].includes(mode)) return;
  if (mode && mode.startsWith('pick-') && !pickerAnchor) return;
  if (mode === 'rail' && (!state().headerHidden || videoFullscreen?.id || (overlayMode && overlayMode !== 'rail'))) return;
  if (mode && !overlayMode) overlayReturnFocus = webContents.getFocusedWebContents();
  const hadOverlayFocus = overlay.webContents.isFocused();
  overlayMode = mode; if (!pickingAccount()) pickerAnchor = undefined;
  // Reorder in place: detaching and reattaching can leave Electron 44 Linux views hidden.
  // https://github.com/electron/electron/issues/54626
  if (mode) win.contentView.addChildView(overlay);
  arrange(); overlay.setVisible(Boolean(mode)); send();
  if (mode && (mode !== 'rail' || focus)) overlay.webContents.focus();
  if (!mode && hadOverlayFocus) {
    const target = overlayReturnFocus && !overlayReturnFocus.isDestroyed() ? overlayReturnFocus : win.webContents;
    target.focus();
  }
}
function editableUI(event) { return ownUI(event) && !privacy?.snapshot().locked; }
ipcMain.handle('privacy:action', (event, action, input) => {
  if (!ownUI(event) || !privacy) return { ok: false };
  if (['unlock', 'biometric'].includes(action)) biometricStartupError = undefined;
  if (['save', 'disable', 'unlock', 'biometric'].includes(action) && event.sender !== overlay?.webContents) return { ok: false };
  if (action === 'cover') return togglePanelCover(input);
  if (action === 'biometric') return biometrics.refresh().then(() => privacy.action(action, input)).finally(send);
  return privacy.action(action, input);
});
function togglePanelCover(input) {
  if (!input || !['left', 'right'].includes(input.side) || privacy.snapshot().locked) return { ok: false };
  return privacy.action('cover', { side: input.side });
}
let blurActions = Promise.resolve();
ipcMain.handle('blur:action', (event, action, input) => {
  if (!editableUI(event)) return { ok: false, error: t('Buka kunci dulu.') };
  const run = async () => {
    if (!editableUI(event)) return { ok: false, error: t('Buka kunci dulu.') };
    const previous = settings.blur, previousPanels = { ...settings.blurPanels };
    if (action === 'toggle' || action === 'set') {
      if (!input || !['left', 'right'].includes(input.side) || (action === 'set' && typeof input.enabled !== 'boolean')) return { ok: false, error: t('Pilih panel kiri atau kanan.') };
      const account = settings.accounts.find(item => item.id === settings.slots[input.side]);
      if ((action === 'toggle' ? !settings.blurPanels[input.side] : input.enabled) && !blurSupport()[account?.service]?.elements.length) return { ok: false, error: t('Blur elemen belum tersedia untuk layanan ini. Gunakan Tutup sementara atau Kunci DuoChat.') };
      settings.blurPanels = { ...settings.blurPanels, [input.side]: action === 'toggle' ? !settings.blurPanels[input.side] : input.enabled };
    } else if (action === 'save' && input && typeof input === 'object' && !Array.isArray(input)) settings.blur = cleanBlurPreferences(input);
    else return { ok: false, error: t('Pengaturan blur tidak valid.') };
    if (Object.values(settings.blurPanels).some(Boolean) && !Object.values(settings.blur.elements).some(Boolean)) {
      settings.blur = previous; settings.blurPanels = previousPanels;
      return { ok: false, error: t('Pilih minimal satu elemen untuk mengaktifkan blur.') };
    }
    try { save(); } catch {
      settings.blur = previous; settings.blurPanels = previousPanels;
      return { ok: false, error: t('Pengaturan belum tersimpan. Periksa penyimpanan lalu coba lagi.') };
    }
    send(); await refreshBlur();
    return { ok: true };
  };
  const operation = blurActions.then(run, run); blurActions = operation.catch(() => {});
  return operation;
});
function ownUI(event) { return win && ((event.sender === win.webContents && event.senderFrame?.url === uiURL) || (overlay && event.sender === overlay.webContents && event.senderFrame?.url === overlayURL)); }
ipcMain.handle('state:get', event => ownUI(event) ? { ...state(), overlayMode } : null);
ipcMain.handle('about:info', event => ownAbout(event) ? { version: app.getVersion(), language: settings.language } : null);
ipcMain.handle('about:close', event => { if (!ownAbout(event)) return null; aboutWindow.close(); return true; });
ipcMain.handle('about:website', event => { if (ownAbout(event)) return shell.openExternal(authorWebsite); });
ipcMain.handle('update:action', (event, action) => { if (!privacy?.snapshot().locked && (ownUI(event) || ownAbout(event))) return updates?.action(action); });
ipcMain.handle('language:set', (event, value) => editableUI(event) ? setLanguage(value) : {ok:false});
ipcMain.handle('theme:set', (event, value) => { if (editableUI(event)) setTheme(value); });
ipcMain.handle('window:action', (event, action) => { if (ownUI(event)) windowAction(action); });
ipcMain.handle('ratio:set', (event, value) => { if (!editableUI(event)) return; settings.ratio = ratio(value); arrange(); });
function reconnectAccount(id) {
  const account = accountById(id), contents = views[id]?.webContents;
  if (!account || !contents || contents.isDestroyed() || accountConcealed(id)) return;
  videoFullscreen?.id === id && videoFullscreen.exit();
  const target = lastServiceURLs.get(id);
  void contents.loadURL(smoke ? `data:text/html,<h1>${SERVICES[account.service].name} smoke fixture</h1>` : navigationAllowed(account.service, target) ? target : SERVICES[account.service].url).catch(() => {});
}
function serviceSender(event, offline = false) {
  const account = settings.accounts.find(account => views[account.id]?.webContents === event.sender);
  if (!account || event.senderFrame !== event.sender.mainFrame) return null;
  const url = event.senderFrame.url;
  const allowed = offline ? ['offline.html', 'offline-en.html'].some(file => url === pathToFileURL(path.join(__dirname, file)).href) : trusted(account.service, url);
  return allowed ? account : null;
}
ipcMain.on('service:activate', event => {
  const account = serviceSender(event);
  if (account?.permissions) void accountActivation.request(account.id);
});
ipcMain.on('service:retry', event => { const account = serviceSender(event, true); if (account) reconnectAccount(account.id); });
ipcMain.handle('service:failure', event => {
  const account = serviceSender(event, true);
  return account ? { name: account.name, message: t(statuses[account.id]?.message || 'Gagal memuat', statuses[account.id]?.values) } : null;
});
ipcMain.on('network:changed', event => { if (ownUI(event)) send(); });
ipcMain.handle('service:action', async (event, id, action) => {
  if (!editableUI(event)) return;
  const account = accountById(id); if (!account || accountConcealed(id)) return;
  const service = account.service;
  if (action === 'reload') reconnectAccount(id);
  if (action === 'browser') await external(SERVICES[service].url, id);
  if (action === 'permissions') {
    const result = await dialog.showMessageBox(win, { type: 'question', message: t('Izin untuk {name}',{name:account.name}), detail: t('Izinkan situs resmi layanan ini memakai kamera, mikrofon, dan notifikasi di DuoChat. Sistem operasi dapat meminta izin tambahan. Dukungan panggilan mengikuti layanan web.'), buttons: [t('Batal'), t('Izinkan'), t('Cabut izin')], defaultId: 0, cancelId: 0 });
    if (result.response !== 0) {
      if (accountById(id) !== account || accountConcealed(id)) return; account.permissions = result.response === 1; if (['whatsapp', 'telegram'].includes(id)) settings.permissions[id] = account.permissions; save(); send();
      if (result.response === 1 && process.platform === 'darwin') {
        const microphone = await mediaGate.request('microphone');
        const camera = await mediaGate.request('camera');
        if (!microphone || !camera) await dialog.showMessageBox(win, {
          type: 'info', message: t('Periksa izin perangkat di macOS'),
          detail: t('Buka System Settings → Privacy & Security → Microphone / Camera, lalu aktifkan DuoChat untuk perangkat yang ingin dipakai. Jika izin baru diubah, tutup dan buka lagi DuoChat. Untuk notifikasi, periksa System Settings → Notifications → DuoChat dan pengaturan notifikasi di layanan.'),
          buttons: [t('Oke')]
        });
      }
    }
  }
});

function accountPickerBounds(width,height) {
 const a=pickerAnchor, w=Math.round(Math.min(360,Math.max(240,a.width))), h=Math.min(settings.accounts.length*42+12,360,height-16);
 const x=Math.max(8,Math.min(width-w-8,Math.round(a.x)));
 const below=a.y+a.height+5, y=below+h<=height-8?below:Math.max(8,a.y-h-5);
 return {x,y:Math.round(y),width:w,height:h};
}
ipcMain.handle('ui:account-picker',(event,side,anchor)=>{
 if (!editableUI(event) || event.sender!==win.webContents || !['left','right'].includes(side)) return {ok:false};
 const [width,height]=win.getContentSize();
 if (!anchor || !['x','y','width','height'].every(key=>Number.isFinite(anchor[key])) || anchor.width<=0 || anchor.height<=0 || anchor.x<0 || anchor.y<0 || anchor.x+anchor.width>width+1 || anchor.y+anchor.height>height+1) return {ok:false};
 if (overlayMode==='pick-'+side) {showOverlay(null);return {ok:true};}
 pickerAnchor=anchor;showOverlay('pick-'+side);return {ok:true};
});

ipcMain.handle('ui:overlay', (event, mode, focus, expectedMode) => { if (ownUI(event) && (expectedMode === undefined || expectedMode === overlayMode)) showOverlay(mode, focus === true); });
let accountActions = Promise.resolve();
ipcMain.handle('account:action', (event, action, input) => {
  if (!editableUI(event)) return null;
  const run = () => handleAccountAction(action, input);
  const operation = accountActions.then(run, run); accountActions = operation.catch(() => {}); return operation;
});
async function handleAccountAction(action, input = {}) {
  if (privacy.snapshot().locked) return { ok: false, error: t('Buka kunci dulu.') };
  if (!input || typeof input !== 'object') return { ok: false, error: t('Permintaan akun tidak valid.') };
  let account = accountById(input.id);
  if (action === 'add') {
    if (!Object.hasOwn(SERVICES, input.service) || settings.accounts.length >= MAX_ACCOUNTS) return { ok: false, error: t('Layanan tidak valid atau batas 30 akun tercapai.') };
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 40) : '';
    if (!name) return { ok: false, error: t('Isi nama akun dulu.') };
    account = { id: 'account-' + randomUUID(), service: input.service, name, keepActive: false, permissions: false };
    settings.accounts.push(account); save(); send(); return { ok: true, id: account.id };
  }
  if (!account) return { ok: false, error: t('Akun tidak ditemukan.') };
  if (action === 'select') {
    if (!['left', 'right'].includes(input.side)) return { ok: false, error: t('Panel tidak valid.') };
    // syncAccounts applies the saved keepActive preference after switching panels.
    switchAccount(settings, input.side, account.id);
  } else if (action === 'rename') {
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 40) : '';
    if (!name) return { ok: false, error: t('Nama akun tidak boleh kosong.') }; account.name = name;
  } else if (action === 'keep') {
    if (typeof input.value !== 'boolean') return { ok: false, error: t('Status akun tidak valid.') };
    if (!input.value && account.keepActive && !Object.values(settings.slots).includes(account.id) && !smoke) {
      const result = await dialog.showMessageBox(win, { type: 'question', message: t('Jeda {name}?',{name:account.name}), detail: t('Halaman akun akan ditutup. Panggilan dan notifikasi akun ini berhenti sampai dibuka lagi.'), buttons: [t('Batal'), t('Jeda')], defaultId: 0, cancelId: 0 });
      if (result.response !== 1 || privacy.snapshot().locked) return { ok: false, error: t('Akun tetap aktif.') };
    }
    account.keepActive = input.value;
  } else if (action === 'remove') {
    if (settings.accounts.length <= 2) return { ok: false, error: t('Sisakan minimal dua akun untuk kedua panel.') };
    if (Object.values(settings.slots).includes(account.id)) return { ok: false, error: t('Ganti akun di panel dulu sebelum menghapusnya.') };
    const result = await dialog.showMessageBox(win, { type: 'warning', message: t('Hapus {name} dari DuoChat?',{name:account.name}), detail: t('Sesi login dan data situs akun ini di komputer akan dihapus. Akun layanan dan percakapan di layanan tidak dihapus.'), buttons: [t('Batal'), t('Hapus dari DuoChat')], defaultId: 0, cancelId: 0 });
    if (result.response !== 1 || privacy.snapshot().locked) return { ok: false, error: t('Penghapusan dibatalkan.') };
    closeAccount(account.id);
    const ses = session.fromPartition(partition(account));
    try { await ses.clearStorageData(); await ses.clearCache(); await ses.closeAllConnections(); } catch { return { ok: false, error: t('Data sesi belum berhasil dihapus. Coba lagi.') }; }
    settings.accounts = settings.accounts.filter(item => item.id !== account.id);
  } else return { ok: false, error: t('Aksi akun tidak dikenal.') };
  save(); await syncAccounts(); return { ok: true, id: account.id };
}
if (primaryInstance) app.whenReady().then(async () => {
  app.userAgentFallback = browserUserAgent(app.userAgentFallback, app.getName());
  settingsPath = path.join(app.getPath('userData'), 'settings.json');
  try { settings = cleanSettings(JSON.parse(fs.readFileSync(settingsPath, 'utf8'))); } catch { settings = cleanSettings(); }
  biometrics = createBiometrics({ t, systemPreferences, packaged: app.isPackaged, getWindow: () => win });
  await biometrics.refresh();
  const privacyPath = path.join(app.getPath('userData'), 'privacy.json');
  let record = privacyDefaults();
  try {
    if (fs.existsSync(privacyPath)) record = JSON.parse(fs.readFileSync(privacyPath, 'utf8'));
    privacy = createPrivacy({
      record, t, changed: privacyChanged,
      persist: next => { const temporary = privacyPath + '.tmp'; fs.writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 }); fs.renameSync(temporary, privacyPath); },
      canBiometric: biometrics.available, promptBiometric: biometrics.prompt
    });
  } catch {
    dialog.showErrorBox(t('Pengaturan privasi tidak terbaca'), t('DuoChat tidak membuka percakapan karena pengaturan privasi rusak. Pulihkan privacy.json dari cadangan di direktori data aplikasi. Jangan hapus profil chat untuk mengatasinya.'));
    app.exit(1); return;
  }
  powerMonitor.on('lock-screen', () => privacy.systemLock());
  powerMonitor.on('suspend', () => privacy.systemLock());
  powerMonitor.on('resume', () => privacy.systemLock());
  idleTimer = setInterval(() => { try { privacy.idle(powerMonitor.getSystemIdleTime()); } catch { /* OS may not expose idle time. */ } }, 5000);
  idleTimer.unref();
  nativeTheme.themeSource = settings.theme === 'auto' ? 'system' : settings.theme;
  win = new BrowserWindow({ show: false, fullscreenable: process.platform !== 'darwin', icon: windowIcon, width: settings.width, height: settings.height, minWidth: 1000, minHeight: 650, title: 'DuoChat', backgroundColor: '#edf2f1', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  accountActivation = createAccountActivation({
    settings, locked: () => privacy.snapshot().locked,
    reveal: () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); if (privacy.snapshot().locked) showOverlay('lock'); },
    activate: (id, side) => {
      const run = async () => {
        if (privacy.snapshot().locked) { await accountActivation.request(id); return; }
        if (!accountById(id)) return;
        videoFullscreen.exit(); showOverlay(null);
        if (!Object.values(settings.slots).includes(id)) { switchAccount(settings, side, id); save(); await syncAccounts(); }
        if (!accountConcealed(id)) views[id]?.webContents.focus();
      };
      const operation = accountActions.then(run, run); accountActions = operation.catch(() => {}); return operation;
    }
  });
  videoFullscreen = createVideoFullscreen({ win, arrange, trace: (event, details) => { if (fullscreenSmoke) console.log('VIDEO FULLSCREEN EVENT', event, details); }, eligible: id => { if (overlayMode === 'rail') showOverlay(null); if (fullscreenSmoke) console.log('VIDEO FULLSCREEN ELIGIBILITY', { id, overlayMode, concealed: accountConcealed(id) }); return Object.values(settings.slots).includes(id) && !accountConcealed(id) && !overlayMode; } });
  updates = createUpdates({ t, app, net, dialog, shell, getWindow: () => aboutWindow && !aboutWindow.isDestroyed() ? aboutWindow : win, getSettings: () => settings, save, notify: send });
  buildMenu();
  nativeTheme.on('updated', () => { if (win && !win.isDestroyed()) updateColors(); });
  updateColors();
  shortcuts(win.webContents);
  win.on('enter-full-screen', () => { fullscreenHeaderVisible = false; updatePresentation(); });
  win.on('leave-full-screen', () => { if (videoFullscreen?.id) videoFullscreen.exit(true, false); fullscreenHeaderVisible = false; updatePresentation(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  await win.loadFile(path.join(__dirname, 'index.html'));
  overlay = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  overlay.setBackgroundColor('#00000000'); overlay.setVisible(false); win.contentView.addChildView(overlay);
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  overlay.webContents.on('will-navigate', event => event.preventDefault()); shortcuts(overlay.webContents);
  await overlay.webContents.loadFile(path.join(__dirname, 'overlay.html'));
  await syncAccounts();
  privacyChanged();
  const startupUnlock = createStartupUnlock({ privacy, canPrompt: () => win.isVisible() && win.isFocused() });
  const unlockOnFirstFocus = () => { void startupUnlock().then(result => { if (!result.ok && !result.skipped) { biometricStartupError = result.error; send(); } }); };
  win.once('focus', unlockOnFirstFocus); win.show();
  if (win.isFocused()) unlockOnFirstFocus();
  updatePresentation(); win.on('resize', () => { if (pickingAccount()) showOverlay(null); arrange(); });
  win.on('blur', () => { if (pickingAccount()) showOverlay(null); });
  if (!smoke && app.isPackaged) updates.start();
  if (pendingFocus) focusExistingWindow();
  win.on('close', () => { save(); clearTimeout(saveTimer); for (const id of Object.keys(views)) closeAccount(id); if (overlay && !overlay.webContents.isDestroyed()) overlay.webContents.close(); });
  if (smoke) setTimeout(() => require(experienceSmoke ? './account-experience-smoke.cjs' : fullscreenSmoke ? './video-fullscreen-smoke.cjs' : dialogSmoke ? './presentation-smoke.cjs' : './smoke.cjs')({ app, win, views, settings, state, overlay, showOverlay, handleAccountAction, privacy, childWindows, powerMonitor, blurControllers, mediaGate, about: () => aboutWindow }).then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); }), 1600);
});
app.on('before-quit', () => { clearInterval(idleTimer); updates?.stop(); });
app.on('window-all-closed', () => app.quit());
