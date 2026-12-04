function activationSide(settings, id) {
 const account = settings.accounts.find(account => account.id === id);
 if (!account) return null;
 return Object.keys(settings.slots).find(side => settings.slots[side] === id) || account.lastSide || 'right';
}
// Keep the most recent request while locked; never bypass the unlock flow.
function createAccountActivation({ settings, locked, reveal, activate }) {
 let pending;
 return {
  async request(id) {
   if (!activationSide(settings, id)) return;
   pending = id; reveal();
   if (!locked()) await this.resume();
  },
  async resume() {
   if (locked() || !pending) return;
   const id = pending; pending = null;
   const side = activationSide(settings, id);
   if (side) await activate(id, side);
  }
 };
}
module.exports = { activationSide, createAccountActivation };
