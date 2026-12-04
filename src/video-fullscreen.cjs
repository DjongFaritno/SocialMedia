// HTML fullscreen in a WebContentsView does not resize its native panel.
function createVideoFullscreen({ win, arrange, eligible, platform = process.platform, trace = () => {} }) {
 let active = null, revision = 0, prepared = null;
 const exitDocument = contents => {
  return contents.isDestroyed() ? Promise.resolve() : contents.executeJavaScript('if (document.fullscreenElement) document.exitFullscreen()').catch(error => { console.warn('HTML fullscreen exit:', error.message); });
 };
 function exit(requestDocument = true, restoreWindow = true) {
  if (!active) return;
  const previous = active, current = ++revision; active = null;
  // Restore panel visibility immediately (including privacy overlays), but let
  // Chromium finish leaving HTML fullscreen before starting the native macOS
  // transition. Concurrent transitions can leave document.fullscreenElement set.
  arrange();
  const finish = () => {
   if (win.isDestroyed() || current !== revision) return;
   // Some window managers restore the outer size before restoring decorations.
   // Restore the prior content area after the native transition finishes.
   const restoreBounds = () => {
    if (!win.isDestroyed() && !active && !win.isFullScreen() && previous.bounds) win.setContentBounds(previous.bounds);
   };
   if (!previous.wasFullscreen && previous.bounds && win.isFullScreen()) win.once('leave-full-screen', restoreBounds);
   if (previous.simple) win.setSimpleFullScreen(false);
   if (restoreWindow) win.setFullScreen(previous.wasFullscreen);
   if (!win.isFullScreen()) restoreBounds();
   arrange();
  };
  return requestDocument ? exitDocument(previous.contents).then(finish) : finish();
 }
 async function prepare(id, contents) {
  trace('prepare', { id, native: win.isFullScreen() });
  if (platform !== 'darwin' || !win.isFullScreen()) return true;
  if (prepared || active || !eligible(id)) return false;
  const entry = { id, contents, wasFullscreen: true }; prepared = entry;
  // A WebContentsView cannot reliably acknowledge HTML fullscreen while its
  // NSWindow is already in a native Space. Leave that Space before granting
  // the HTML request, then restore it when the video exits.
  const left = await new Promise(resolve => {
   const done = () => { clearTimeout(timer); resolve(true); };
   const timer = setTimeout(() => { win.removeListener('leave-full-screen', done); resolve(false); }, 8000);
   win.once('leave-full-screen', done); win.setFullScreen(false);
  });
  if (!left || win.isDestroyed() || contents.isDestroyed() || !eligible(id)) {
   prepared = null;
   if (!win.isDestroyed()) win.setFullScreen(true);
   return false;
  }
  entry.timer = setTimeout(() => {
   if (prepared === entry) { prepared = null; if (!win.isDestroyed()) win.setFullScreen(true); }
  }, 8000);
  return true;
 }
 function attach(id, contents) {
  contents.on('enter-html-full-screen', () => {
   trace('enter-html', { id, native: win.isFullScreen(), prepared: Boolean(prepared) });
   if (!eligible(id)) { exitDocument(contents); return; }
   if (active?.contents === contents) return;
   const preparation = prepared?.contents === contents ? prepared : null;
   if (preparation) { clearTimeout(preparation.timer); prepared = null; }
   const previous = active;
   if (active) exit();
   revision++;
   active = { id, contents, wasFullscreen: preparation ? true : previous ? previous.wasFullscreen : win.isFullScreen(), bounds: previous ? previous.bounds : !win.isFullScreen() && !win.isMaximized() ? win.getContentBounds() : null };
   // Native macOS Spaces transitions can leave a child WebContentsView's
   // HTML fullscreen state waiting for a window-level acknowledgement. Video
   // uses the supported pre-Lion mode instead; existing native fullscreen stays.
   active.simple = previous ? previous.simple : platform === 'darwin' && (Boolean(preparation) || !active.wasFullscreen);
   const enterWindow = () => {
    if (active?.contents !== contents || win.isDestroyed()) return;
    if (active.simple) win.setSimpleFullScreen(true);
    else if (!win.isFullScreen()) win.setFullScreen(true);
    arrange(); contents.focus();
   };
   if (platform === 'darwin' && active.simple) {
    // The native event precedes Chromium's fullscreen acknowledgement. Changing
    // the NSWindow synchronously here can strand requestFullscreen's promise.
    void contents.executeJavaScript('new Promise(resolve => { const done = () => requestAnimationFrame(() => resolve()); if (document.fullscreenElement) done(); else document.addEventListener("fullscreenchange", done, { once: true }); })').then(enterWindow).catch(() => {});
   } else {
    // When the window is already fullscreen, resizing the child view is what
    // delivers the visual-properties acknowledgement Chromium is waiting for.
    enterWindow();
   }
  });
  contents.on('leave-html-full-screen', () => { trace('leave-html', { id }); if (active?.contents === contents) void exit(); });
  contents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
   if (mainFrame && !inPlace && active?.contents === contents) exit();
  });
  for (const event of ['render-process-gone', 'destroyed']) contents.on(event, () => {
   if (active?.contents === contents) exit(false);
  });
 }
 return { attach, prepare, exit, get id() { return active?.id; } };
}
module.exports = { createVideoFullscreen };
