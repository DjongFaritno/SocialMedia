const assert = require('node:assert/strict');
const { SERVICES } = require('./accounts.cjs');
module.exports = async ({ win, views, settings, showOverlay }) => {
 const wait = async predicate => {
  const deadline = Date.now() + 8000;
  while (!await predicate()) {
   if (Date.now() > deadline) throw Error('Fullscreen transition timed out');
   await new Promise(resolve => setTimeout(resolve, 40));
  }
 };
 const sameBounds = (a, b) => ['x', 'y', 'width', 'height'].every(key => a[key] === b[key]);
 for (const side of ['left', 'right']) {
  const view = views[settings.slots[side]], other = views[settings.slots[side === 'left' ? 'right' : 'left']];
  const contents = view.webContents, originalURL = contents.getURL();
  const service = settings.accounts.find(a => a.id === settings.slots[side]).service;
  await contents.session.protocol.handle('https', () => new Response('<video id="video" controls></video>', { headers: { 'Content-Type': 'text/html' } }));
  try {
   await contents.loadURL(SERVICES[service].url);
   for (const initiallyFullscreen of [false, true]) {
    win.setFullScreen(initiallyFullscreen);
    await wait(() => win.isFullScreen() === initiallyFullscreen);
    await new Promise(resolve => setTimeout(resolve, 200));
    const oldBounds = view.getBounds();
    await contents.executeJavaScript('document.querySelector("video").requestFullscreen()', true);
    await wait(() => {
     const [width, height] = win.getContentSize();
     return win.isFullScreen() && sameBounds(view.getBounds(), { x: 0, y: 0, width, height }) && !other.getVisible();
    });
    assert.equal(await contents.executeJavaScript('document.fullscreenElement.id'), 'video');
    if (initiallyFullscreen) await contents.executeJavaScript('document.exitFullscreen()');
    else { contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' }); }
    await wait(async () => !await contents.executeJavaScript('Boolean(document.fullscreenElement)') && win.isFullScreen() === initiallyFullscreen && sameBounds(view.getBounds(), oldBounds) && other.getVisible()).catch(async error => { console.error({side, initiallyFullscreen, htmlFullscreen: await contents.executeJavaScript('Boolean(document.fullscreenElement)'), nativeFullscreen: win.isFullScreen(), oldBounds, bounds: view.getBounds(), otherVisible: other.getVisible()}); throw error; });
   }
   win.setFullScreen(false); await wait(() => !win.isFullScreen());
   await contents.executeJavaScript('document.querySelector("video").requestFullscreen()', true);
   await wait(() => win.isFullScreen());
   showOverlay('manage');
   await wait(async () => !await contents.executeJavaScript('Boolean(document.fullscreenElement)') && !win.isFullScreen());
   assert.equal(view.getVisible(), false, 'Modal privacy boundary remains above the video');
   showOverlay(null);
  } finally {
   contents.session.protocol.unhandle('https');
   await contents.loadURL(originalURL);
  }
 }
 console.log('VIDEO FULLSCREEN PASS: both panels fill window, Escape/player exit restore layout and native mode, overlays dismiss video.');
};
