const assert = require('node:assert/strict');
const { SERVICES } = require('./accounts.cjs');
const { isWindowFullscreen, setWindowFullscreen } = require('./video-fullscreen.cjs');
module.exports = async ({ win, views, settings, showOverlay }) => {
 const wait = async predicate => {
  const deadline = Date.now() + 8000;
  while (!await predicate()) {
   if (Date.now() > deadline) throw Error('Fullscreen transition timed out');
   await new Promise(resolve => setTimeout(resolve, 40));
  }
 };
 const simpleFullscreen = () => process.platform === 'darwin' && win.isSimpleFullScreen();
 const fullscreen = () => isWindowFullscreen(win);
 const setAppFullscreen = async value => {
  if (process.platform === 'darwin') { setWindowFullscreen(win, value); return; }
  if (win.isFullScreen() === value) return;
  await new Promise((resolve, reject) => {
   const event = value ? 'enter-full-screen' : 'leave-full-screen';
   const timer = setTimeout(() => { win.removeListener(event, done); reject(Error('Native fullscreen transition timed out')); }, 10000);
   const done = () => { clearTimeout(timer); resolve(); };
   win.once(event, done); win.setFullScreen(value);
  });
 };
 const evaluate = (contents, script, gesture = false) => new Promise((resolve, reject) => {
  const timer = setTimeout(async () => {
   console.error('VIDEO FULLSCREEN SCRIPT TIMEOUT', script, { native: win.isFullScreen(), simple: simpleFullscreen(), document: await contents.executeJavaScript('({ focused: document.hasFocus(), visibility: document.visibilityState, fullscreen: Boolean(document.fullscreenElement) })') });
   reject(Error('Fullscreen script timed out'));
  }, 12000);
  contents.executeJavaScript(script, gesture).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
 });
 const sameBounds = (a, b) => ['x', 'y', 'width', 'height'].every(key => a[key] === b[key]);
 for (const side of ['left', 'right']) {
  const view = views[settings.slots[side]], other = views[settings.slots[side === 'left' ? 'right' : 'left']];
  const contents = view.webContents, originalURL = contents.getURL();
  const service = settings.accounts.find(a => a.id === settings.slots[side]).service;
  await contents.session.protocol.handle('https', () => new Response('<video id="video" controls></video>', { headers: { 'Content-Type': 'text/html' } }));
  try {
   await contents.loadURL(SERVICES[service].url);
   for (const initiallyFullscreen of [false, true]) {
    console.log('VIDEO FULLSCREEN CASE', side, initiallyFullscreen ? 'fullscreen-window' : 'normal-window');
    await setAppFullscreen(initiallyFullscreen);
    await new Promise(resolve => setTimeout(resolve, process.platform === 'darwin' ? 1200 : 200));
    const oldBounds = view.getBounds();
    win.focus(); contents.focus();
    console.log('VIDEO FULLSCREEN REQUEST', await contents.executeJavaScript('({ focused: document.hasFocus(), visibility: document.visibilityState, fullscreen: Boolean(document.fullscreenElement) })'));
    await evaluate(contents, 'document.querySelector("video").requestFullscreen()', true);
    console.log('VIDEO FULLSCREEN ENTERED');
    await wait(() => {
     const [width, height] = win.getContentSize();
     return fullscreen() && sameBounds(view.getBounds(), { x: 0, y: 0, width, height }) && !other.getVisible();
    }).catch(async error => { console.error('ENTER STATE', { fullscreen: fullscreen(), bounds: view.getBounds(), size: win.getContentSize(), otherVisible: other.getVisible(), html: await contents.executeJavaScript('Boolean(document.fullscreenElement)') }); throw error; });
    assert.equal(await contents.executeJavaScript('document.fullscreenElement.id'), 'video');
    console.log('VIDEO FULLSCREEN EXIT REQUEST');
    if (initiallyFullscreen) await evaluate(contents, 'document.exitFullscreen()');
    else { contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' }); }
    await wait(async () => !await contents.executeJavaScript('Boolean(document.fullscreenElement)') && fullscreen() === initiallyFullscreen && sameBounds(view.getBounds(), oldBounds) && other.getVisible()).catch(async error => { console.error({side, initiallyFullscreen, htmlFullscreen: await contents.executeJavaScript('Boolean(document.fullscreenElement)'), nativeFullscreen: win.isFullScreen(), simpleFullscreen: win.isSimpleFullScreen(), oldBounds, bounds: view.getBounds(), otherVisible: other.getVisible()}); throw error; });
   }
   await setAppFullscreen(false);
   await evaluate(contents, 'document.querySelector("video").requestFullscreen()', true);
   await wait(fullscreen);
   showOverlay('manage');
   await wait(async () => !await contents.executeJavaScript('Boolean(document.fullscreenElement)') && !fullscreen());
   assert.equal(view.getVisible(), false, 'Modal privacy boundary remains above the video');
   showOverlay(null);
  } finally {
   contents.session.protocol.unhandle('https');
   await contents.loadURL(originalURL);
  }
 }
 console.log('VIDEO FULLSCREEN PASS: both panels fill window, Escape/player exit restore layout and native mode, overlays dismiss video.');
};
