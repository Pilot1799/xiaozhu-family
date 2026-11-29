"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCastHandler = exports.normalizeCastTarget = exports.CastAccessStore = void 0;
const node_crypto_1 = __importDefault(require("node:crypto"));
const security_1 = require("../auth/security");
// Receiver capabilities carry access to one immutable resource, never an account token.
class CastAccessStore {
    now;
    ttl;
    grants = new Map();
    constructor(now = Date.now, ttl = 2 * 60 * 60 * 1000) {
        this.now = now;
        this.ttl = ttl;
    }
    issue(target, mime, identity) {
        for (const [key, grant] of this.grants)
            if (grant.expiresAt <= this.now())
                this.grants.delete(key);
        const owned = [...this.grants].filter(([, grant]) => grant.identity.owner === identity.owner);
        while (owned.length >= 16)
            this.grants.delete(owned.shift()[0]);
        if (this.grants.size >= 1024)
            throw new Error('Too many Cast streams');
        const id = node_crypto_1.default.randomBytes(32).toString('hex');
        const grant = { target, mime, identity, expiresAt: this.now() + this.ttl };
        this.grants.set(id, grant);
        return { id, expiresAt: grant.expiresAt };
    }
    get(id) {
        const grant = this.grants.get(id);
        if (!grant)
            return null;
        if (grant.expiresAt <= this.now() || !grant.identity.valid()) {
            this.grants.delete(id);
            return null;
        }
        return grant;
    }
    revoke(id, owner) {
        if (this.grants.get(id)?.identity.owner !== owner)
            return false;
        return this.grants.delete(id);
    }
}
exports.CastAccessStore = CastAccessStore;
const normalizeCastTarget = async (input) => {
    if (typeof input !== 'string' || input.length > 16384)
        throw new Error('Invalid media URL');
    if (!input.startsWith('/') || input.startsWith('//')) {
        const { url } = await (0, security_1.resolvePublicUrl)(input);
        return '/api/music/download?' + new URLSearchParams({ url: url.href, inline: '1' });
    }
    const url = new URL(input, 'https://local.invalid');
    const allowed = url.pathname.startsWith('/api/music/cache/file/') ||
        url.pathname === '/api/music/custom/file' || url.pathname.startsWith('/api/music/custom/file/') ||
        url.pathname === '/api/music/cache/cover' || url.pathname === '/api/music/custom/cover';
    if (url.pathname === '/api/music/download') {
        const upstream = url.searchParams.get('url');
        if (!upstream)
            throw new Error('Missing media URL');
        const { url: remote } = await (0, security_1.resolvePublicUrl)(upstream);
        return '/api/music/download?' + new URLSearchParams({ url: remote.href, inline: '1' });
    }
    if (!allowed)
        throw new Error('Only music resources can be cast');
    url.searchParams.delete('token');
    url.hash = '';
    return url.pathname + url.search;
};
exports.normalizeCastTarget = normalizeCastTarget;
const types = new Set(['audio/mpeg', 'audio/flac', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm', 'image/jpeg', 'image/png']);
const createCastHandler = (identify, store = new CastAccessStore()) => async (req, res) => {
    const url = new URL(req.url || '/', 'http://local.invalid');
    if (url.pathname !== '/api/music/cast/session' && url.pathname !== '/api/music/cast/media')
        return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    const id = url.searchParams.get('id') || '';
    if (url.pathname === '/api/music/cast/media') {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            json(405, { error: 'Method not allowed' });
            return true;
        }
        const grant = store.get(id);
        if (!grant) {
            json(401, { error: 'Cast stream expired or revoked' });
            return true;
        }
        // Ignore all receiver-supplied routing and credentials. The normal music
        // handlers still enforce ownership, containment and upstream DNS checks.
        req.url = grant.target;
        for (const key of ['cookie', 'x-user-name', 'x-user-token', 'x-frontend-auth'])
            delete req.headers[key];
        Object.assign(req.headers, grant.identity.headers);
        req.castContentType = grant.mime;
        return false;
    }
    const identity = identify(req);
    if (!identity) {
        json(401, { error: 'Sign in to cast' });
        return true;
    }
    if (req.method === 'DELETE') {
        json(store.revoke(id, identity.owner) ? 200 : 404, { success: true });
        return true;
    }
    if (req.method === 'GET') {
        const grant = store.get(id);
        if (!grant || grant.identity.owner !== identity.owner) {
            json(404, { error: 'Cast stream unavailable' });
            return true;
        }
        json(200, { url: grant.target, mime: grant.mime });
        return true;
    }
    if (req.method !== 'POST') {
        json(405, { error: 'Method not allowed' });
        return true;
    }
    try {
        let body = '';
        for await (const chunk of req) {
            body += chunk;
            if (body.length > 20000)
                throw new Error('Request too large');
        }
        const data = JSON.parse(body);
        const target = await (0, exports.normalizeCastTarget)(data.url);
        const mime = types.has(data.mime) ? data.mime : 'audio/mpeg';
        const grant = store.issue(target, mime, identity);
        json(200, { ...grant, url: '/api/music/cast/media?id=' + grant.id, mime });
    }
    catch {
        json(400, { error: 'Cannot cast this URL. Use a server or online music source.' });
    }
    return true;
};
exports.createCastHandler = createCastHandler;
