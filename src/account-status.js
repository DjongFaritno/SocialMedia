(function (root, factory) {
 const api = factory();
 if (typeof module === 'object' && module.exports) module.exports = api;
 else root.DuoAccountStatus = api;
})(typeof globalThis === 'object' ? globalThis : this, () => {
 function describe(account, state) {
  const side = Object.keys(state.slots).find(side => state.slots[side] === account.id);
  const activity = side ? (side === 'left' ? 'Panel kiri' : 'Panel kanan') : account.keepActive ? 'Aktif di latar belakang' : 'Dijeda';
  if (!side && !account.keepActive) return { kind: 'paused', symbol: 'II', activity, detail: 'Akun dijeda; notifikasi tidak diterima.' };
  const status = state.statuses?.[account.id];
  if (state.networkOnline === false) return { kind: 'error', symbol: '!', activity, detail: 'Tidak ada koneksi internet.' };
  if (status?.state === 'error') return { kind: 'error', symbol: '!', activity, detail: status.message || 'Gagal memuat', values: status.values };
  if (status?.state !== 'ready') return { kind: 'loading', symbol: '…', activity, detail: 'Memuat…' };
  return { kind: side ? 'panel' : 'background', symbol: side ? (side === 'left' ? 'L' : 'R') : '●', activity, detail: account.permissions ? 'Web dimuat · izin notifikasi aktif' : 'Web dimuat · izin notifikasi nonaktif' };
 }
 return { describe };
});
