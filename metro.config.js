const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);

// expo-sqlite usa WebAssembly y SharedArrayBuffer en web.
if (!config.resolver.assetExts.includes('wasm')) config.resolver.assetExts.push('wasm');
const previous = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const handler = previous ? previous(middleware, server) : middleware;
  return (request, response, next) => {
    response.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    handler(request, response, next);
  };
};
module.exports = config;
