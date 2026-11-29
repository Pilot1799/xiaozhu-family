"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.withCacheBrowseLocation = exports.getCacheBrowseLocation = void 0;
const node_async_hooks_1 = require("node:async_hooks");
const browseLocation = new node_async_hooks_1.AsyncLocalStorage();
// Browsing must never update the user's persistent cache/download destination.
const getCacheBrowseLocation = () => browseLocation.getStore();
exports.getCacheBrowseLocation = getCacheBrowseLocation;
const withCacheBrowseLocation = (requestUrl, callback) => {
    if (!requestUrl.startsWith('/api/music/cache/') && !requestUrl.startsWith('/api/music/remaster/start?') && !requestUrl.startsWith('/api/music/auto-link/')) {
        return browseLocation.run(undefined, callback);
    }
    const url = new URL(requestUrl, 'http://localhost');
    const location = url.searchParams.get('browseLocation');
    const isBrowseRequest = url.pathname.startsWith('/api/music/auto-link/') || url.pathname === '/api/music/remaster/start' ||
        (url.pathname.startsWith('/api/music/cache/') &&
            !['/api/music/cache/config', '/api/music/cache/rename'].includes(url.pathname));
    return browseLocation.run(isBrowseRequest && (location === 'root' || location === 'data') ? location : undefined, callback);
};
exports.withCacheBrowseLocation = withCacheBrowseLocation;
