module.exports = new Proxy({}, { get: (t, k) => (k === 'default' ? module.exports : k === '__esModule' ? true : async () => null) });
