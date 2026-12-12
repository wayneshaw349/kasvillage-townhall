// in-memory SecureStore for tests (reading back what a test wrote is the point)
const m = new Map();
module.exports = {
  getItemAsync: async (k) => (m.has(k) ? m.get(k) : null),
  setItemAsync: async (k, v) => { m.set(k, String(v)); },
  deleteItemAsync: async (k) => { m.delete(k); },
  WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 1,
  __mem: m,
};
