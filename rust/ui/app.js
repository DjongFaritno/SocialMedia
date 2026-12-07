'use strict';
const invoke = (command, args) => window.__TAURI__.core.invoke(command, args);
let current;
const message = document.querySelector('#message');
function render(settings) {
  current = settings;
  for (const section of document.querySelectorAll('[data-side]')) {
    const side = section.dataset.side;
    const select = section.querySelector('.account');
    select.replaceChildren(...settings.accounts.map(account => {
      const option = document.createElement('option'); option.value = account.id;
      const active = Object.values(settings.slots).includes(account.id);
      option.textContent = `${account.name} · ${active ? 'di panel' : account.keepActive ? 'latar belakang' : 'dijeda'}`;
      return option;
    }));
    select.value = settings.slots[side];
    section.querySelector('.keep').checked = settings.accounts.find(a => a.id === select.value).keepActive;
  }
}
async function action(task) {
  const controls = [...document.querySelectorAll('button,input,select')]; controls.forEach(c => c.disabled = true);
  try { const result = await task(); if (result) render(result); message.textContent = 'Tersimpan'; }
  catch (error) { message.textContent = String(error); try { render(await invoke('snapshot')); } catch {} }
  finally { controls.forEach(c => c.disabled = false); }
}
document.querySelector('#add').addEventListener('submit', event => {
  event.preventDefault(); void action(async () => {
    const result = await invoke('add_account', { service: document.querySelector('#service').value, name: document.querySelector('#name').value });
    document.querySelector('#name').value = ''; return result;
  });
});
for (const section of document.querySelectorAll('[data-side]')) {
  const side = section.dataset.side;
  section.querySelector('.account').addEventListener('change', event => void action(() => invoke('change_account', { side, id: event.target.value })));
  section.querySelector('.keep').addEventListener('change', event => void action(() => invoke('keep_active', { id: current.slots[side], enabled: event.target.checked })));
  section.querySelector('.retry').addEventListener('click', () => void action(() => invoke('reconnect', { id: current.slots[side] })));
}
void action(() => invoke('snapshot'));
