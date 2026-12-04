// HTML fullscreen in a WebContentsView does not resize its native panel.
function createVideoFullscreen({ win, arrange, eligible, platform = process.platform }) {
 let active = null, revision = 0;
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
   else if (restoreWindow) win.setFullScreen(previous.wasFullscreen);
   if (!win.isFullScreen()) restoreBounds();
   arrange();
  };
  return requestDocument ? exitDocument(previous.contents).then(finish) : finish();
 }
 function attach(id, contents) {
  contents.on('enter-html-full-screen', () => {
   if (!eligible(id)) { exitDocument(contents); return; }
   if (active?.contents === contents) return;
   const previous = active;
   if (active) exit();
   revision++;
   active = { id, contents, wasFullscreen: previous ? previous.wasFullscreen : win.isFullScreen(), bounds: previous ? previous.bounds : !win.isFullScreen() && !win.isMaximized() ? win.getContentBounds() : null };
   // Native macOS Spaces transitions can leave a child WebContentsView's
   // HTML fullscreen state waiting for a window-level acknowledgement. Video
   // uses the supported pre-Lion mode instead; existing native fullscreen stays.
   active.simple = previous ? previous.simple : platform === 'darwin' && !active.wasFullscreen;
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
  contents.on('leave-html-full-screen', () => { if (active?.contents === contents) void exit(); });
  contents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
   if (mainFrame && !inPlace && active?.contents === contents) exit();
  });
  for (const event of ['render-process-gone', 'destroyed']) contents.on(event, () => {
   if (active?.contents === contents) exit(false);
  });
 }
 return { attach, exit, get id() { return active?.id; } };
}
module.exports = { createVideoFullscreen };
