const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createVideoFullscreen, isWindowFullscreen, setWindowFullscreen } = require('../src/video-fullscreen.cjs');
function fixture(initial = false, platform = 'linux') {
 let simple = platform === 'darwin' && initial;
 let fullscreen = platform !== 'darwin' && initial, allowed = true, layouts = 0;
 const win = Object.assign(new EventEmitter(), { isSimpleFullScreen: () => simple, setSimpleFullScreen: value => { simple = value; }, isFullScreen: () => fullscreen, setFullScreen: value => { fullscreen = value; win.emit(value ? 'enter-full-screen' : 'leave-full-screen'); }, isDestroyed: () => false, isMaximized: () => false, getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }), setContentBounds() {} });
 const contents = new EventEmitter();
 let exits = 0;
 Object.assign(contents, { isDestroyed: () => false, executeJavaScript: async () => { exits++; }, focus() {} });
 const controller = createVideoFullscreen({ win, platform, arrange: () => layouts++, eligible: () => allowed });
 controller.attach('video', contents);
 return { controller, contents, win, deny: () => { allowed = false; }, get exits() { return exits; }, get layouts() { return layouts; } };
}
test('HTML fullscreen owns the entire window and restores its previous native mode', async () => {
 for (const initial of [false, true]) {
  const f = fixture(initial);
  f.contents.emit('enter-html-full-screen');
  assert.equal(f.controller.id, 'video'); assert.equal(f.win.isFullScreen(), true);
  f.contents.emit('enter-html-full-screen'); // Duplicate events must not overwrite the prior mode.
  f.contents.emit('leave-html-full-screen');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.controller.id, undefined); assert.equal(f.win.isFullScreen(), initial);
  assert.equal(f.layouts, 3);
 }
});
test('Escape/privacy exit releases the document and ignores its late leave event', async () => {
 const f = fixture(); f.contents.emit('enter-html-full-screen'); await f.controller.exit();
 assert.equal(f.exits, 1); assert.equal(f.win.isFullScreen(), false);
 f.contents.emit('leave-html-full-screen'); assert.equal(f.layouts, 3);
});
test('hidden accounts cannot take over the window', () => {
 const f = fixture(); f.deny(); f.contents.emit('enter-html-full-screen');
 assert.equal(f.controller.id, undefined); assert.equal(f.win.isFullScreen(), false); assert.equal(f.exits, 1);
});
test('native fullscreen exit is not reversed when video started in fullscreen', () => {
 const f = fixture(true); f.contents.emit('enter-html-full-screen');
 f.win.setFullScreen(false); f.controller.exit(true, false);
 assert.equal(f.win.isFullScreen(), false); assert.equal(f.exits, 1);
});
test('navigation, crashes and destruction restore the window; in-page navigation does not', async () => {
 for (const event of ['did-start-navigation', 'render-process-gone', 'destroyed']) {
  const f = fixture(); f.contents.emit('enter-html-full-screen');
  f.contents.emit('did-start-navigation', {}, 'https://example.com/#x', true, true);
  assert.equal(f.controller.id, 'video');
  f.contents.emit(event, {}, 'https://example.com/', false, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.controller.id, undefined); assert.equal(f.win.isFullScreen(), false);
 }
});

test('native exit waits for Chromium to clear HTML fullscreen', async () => {
 const f = fixture(); let finishDocument;
 f.contents.executeJavaScript = () => new Promise(resolve => { finishDocument = resolve; });
 f.contents.emit('enter-html-full-screen');
 const exited = f.controller.exit();
 assert.equal(f.controller.id, undefined, 'Panel/privacy layout is released immediately');
 assert.equal(f.win.isFullScreen(), true, 'Native transition must wait for the document');
 finishDocument(); await exited;
 assert.equal(f.win.isFullScreen(), false);
});

test('macOS video restores both normal and existing app fullscreen without Spaces', async () => {
 for (const initial of [false, true]) {
  const f = fixture(initial, 'darwin');
  f.contents.emit('enter-html-full-screen'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.win.isSimpleFullScreen(), true); assert.equal(f.win.isFullScreen(), false);
  await f.controller.exit();
  assert.equal(f.win.isSimpleFullScreen(), initial); assert.equal(f.win.isFullScreen(), false);
 }
});
test('app fullscreen helpers use the same mode as video on each platform', () => {
 for (const platform of ['darwin', 'linux', 'win32']) {
  const f = fixture(false, platform);
  setWindowFullscreen(f.win, true, platform); assert.equal(isWindowFullscreen(f.win, platform), true);
  if (platform === 'darwin') assert.equal(f.win.isFullScreen(), false);
  setWindowFullscreen(f.win, false, platform); assert.equal(isWindowFullscreen(f.win, platform), false);
 }
});
