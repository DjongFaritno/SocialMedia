// macOS uses one fullscreen mode for the shell and embedded video. Keeping both
// in the current Space avoids unsupported child-view native-Space transitions.
function isWindowFullscreen(win, platform = process.platform) {
 return platform === 'darwin' ? win.isSimpleFullScreen() : win.isFullScreen();
}
function setWindowFullscreen(win, value, platform = process.platform) {
 if (isWindowFullscreen(win, platform) === value) return;
 if (platform === 'darwin') win.setSimpleFullScreen(value);
 else win.setFullScreen(value);
}
// HTML fullscreen in a WebContentsView does not resize its native panel.
function createVideoFullscreen({ win, arrange, eligible, platform = process.platform, trace = () => {} }) {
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
    if (!win.isDestroyed() && !active && !isWindowFullscreen(win, platform) && previous.bounds) win.setContentBounds(previous.bounds);
   };
   if (platform !== 'darwin' && !previous.wasFullscreen && previous.bounds && isWindowFullscreen(win, platform)) win.once('leave-full-screen', restoreBounds);
   if (restoreWindow) setWindowFullscreen(win, previous.wasFullscreen, platform);
   if (!isWindowFullscreen(win, platform)) restoreBounds();
   arrange();
  };
  return requestDocument ? exitDocument(previous.contents).then(finish) : finish();
 }
 function attach(id, contents) {
  contents.on('enter-html-full-screen', () => {
   trace('enter-html', { id, fullscreen: isWindowFullscreen(win, platform) });
   if (!eligible(id)) { exitDocument(contents); return; }
   if (active?.contents === contents) return;
   const previous = active;
   if (active) exit();
   revision++;
   active = { id, contents, wasFullscreen: previous ? previous.wasFullscreen : isWindowFullscreen(win, platform), bounds: previous ? previous.bounds : !isWindowFullscreen(win, platform) && !win.isMaximized() ? win.getContentBounds() : null };
   const enterWindow = () => {
    trace('resize', { id, fullscreen: isWindowFullscreen(win, platform) });
    if (active?.contents !== contents || win.isDestroyed()) return;
    setWindowFullscreen(win, true, platform);
    arrange(); contents.focus();
   };
   if (platform === 'darwin') {
    // The native event precedes Chromium's fullscreen acknowledgement. Changing
    // the NSWindow synchronously here can strand requestFullscreen's promise.
    void contents.executeJavaScript('new Promise(resolve => { const done = () => setTimeout(resolve, 0); if (document.fullscreenElement) done(); else document.addEventListener("fullscreenchange", done, { once: true }); })').then(enterWindow).catch(() => {});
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
 return { attach, exit, get id() { return active?.id; } };
}
module.exports = { createVideoFullscreen, isWindowFullscreen, setWindowFullscreen };
