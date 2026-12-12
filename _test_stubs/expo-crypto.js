const c = require('crypto');
module.exports = { getRandomBytesAsync: async (n) => c.randomBytes(n), getRandomBytes: (n) => c.randomBytes(n), digestStringAsync: async () => '', CryptoDigestAlgorithm: { SHA256: 'SHA-256' } };
