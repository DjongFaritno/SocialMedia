// HTML fullscreen in a WebContentsView does not resize its native panel.
function createVideoFullscreen({ win, arrange, eligible }) {
 let active = null;
 const exitDocument = contents => {
  if (!contents.isDestroyed()) void contents.executeJavaScript('if (document.fullscreenElement) document.exitFullscreen()').catch(() => {});
 };
 function exit(requestDocument = true, restoreWindow = true) {
  if (!active) return;
  const previous = active; active = null;
  if (requestDocument) exitDocument(previous.contents);
  if (!win.isDestroyed()) {
   // Some window managers restore the outer size before restoring decorations.
   // Restore the prior content area after the native transition finishes.
   const restoreBounds = () => {
    if (!win.isDestroyed() && !active && !win.isFullScreen() && previous.bounds) win.setContentBounds(previous.bounds);
   };
   if (!previous.wasFullscreen && previous.bounds && win.isFullScreen()) win.once('leave-full-screen', restoreBounds);
   if (restoreWindow) win.setFullScreen(previous.wasFullscreen);
   if (!win.isFullScreen()) restoreBounds();
   arrange();
  }
 }
 function attach(id, contents) {
  contents.on('enter-html-full-screen', () => {
   if (!eligible(id)) { exitDocument(contents); return; }
   if (active?.contents === contents) return;
   if (active) exit();
   active = { id, contents, wasFullscreen: win.isFullScreen(), bounds: !win.isFullScreen() && !win.isMaximized() ? win.getContentBounds() : null };
   win.setFullScreen(true); arrange(); contents.focus();
  });
  contents.on('leave-html-full-screen', () => { if (active?.contents === contents) exit(false); });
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
