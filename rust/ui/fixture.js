'use strict';
(async () => {
  const invoke = window.__TAURI__.core.invoke;
  try {
    const identity = await invoke('smoke_identity');
    let denied = false;
    try { await invoke('snapshot'); } catch { denied = true; }
    if (!denied) throw Error('Service view gained native account access');
    const existing = localStorage.getItem('profile-owner');
    if (existing && existing !== identity) throw Error('Accounts share a storage profile');
    if (!existing) { localStorage.setItem('profile-owner', identity); location.reload(); return; }
    await invoke('smoke_report', { ok: true, error: '' });
  } catch (error) { await invoke('smoke_report', { ok: false, error: String(error) }); }
})();
