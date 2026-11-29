"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchPublicBuffer = exports.resolvePublicUrl = exports.isPublicAddress = exports.parseCookies = exports.resolveContainedPath = exports.normalizeSourceOwner = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const promises_1 = require("node:dns/promises");
const node_net_1 = require("node:net");
const node_http_1 = __importDefault(require("node:http"));
const node_https_1 = __importDefault(require("node:https"));
// 当本机系统 DNS 受残留代理/Fake-IP 污染返回 127.x / 198.18.x 等受限地址时，使用公共 DNS 兜底解析真实公网 IP
const fallbackResolver = new promises_1.Resolver({ timeout: 3000, tries: 1 });
fallbackResolver.setServers(['223.5.5.5', '119.29.29.29']);
const normalizeSourceOwner = (name) => {
    if (!name || ['open', '_open', 'default'].includes(name))
        return 'open';
    if (typeof name !== 'string' || name === '.' || name === '..' || /[\\/\0]/.test(name)) {
        throw new Error('Invalid source owner');
    }
    return name;
};
exports.normalizeSourceOwner = normalizeSourceOwner;
const resolveContainedPath = (root, name) => {
    const base = node_path_1.default.resolve(root);
    const target = node_path_1.default.resolve(base, name);
    const contains = (parent, child) => child === parent || child.startsWith(parent.endsWith(node_path_1.default.sep) ? parent : parent + node_path_1.default.sep);
    if (!contains(base, target))
        throw new Error('Path traversal detected');
    // Check the nearest existing ancestor as well, including symlinks on write paths.
    let ancestor = target;
    while (!node_fs_1.default.existsSync(ancestor) && ancestor !== node_path_1.default.dirname(ancestor))
        ancestor = node_path_1.default.dirname(ancestor);
    if (node_fs_1.default.existsSync(base) && !contains(node_fs_1.default.realpathSync(base), node_fs_1.default.realpathSync(ancestor))) {
        throw new Error('Path traversal detected');
    }
    return target;
};
exports.resolveContainedPath = resolveContainedPath;
const parseCookies = (header) => {
    const cookies = Object.create(null);
    for (const part of (header || '').split(';')) {
        const index = part.indexOf('=');
        if (index < 1)
            continue;
        const key = part.slice(0, index).trim();
        if (Object.hasOwn(cookies, key))
            continue;
        try {
            cookies[key] = decodeURIComponent(part.slice(index + 1).trim());
        }
        catch { /* ignore malformed cookies */ }
    }
    return cookies;
};
exports.parseCookies = parseCookies;
const isPublicAddress = (address) => {
    const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
    if ((0, node_net_1.isIP)(ip) === 4) {
        const [a, b, c] = ip.split('.').map(Number);
        return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
            (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
            (a === 192 && b === 0 && [0, 2].includes(c)) ||
            (a === 198 && ([18, 19].includes(b) || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
    }
    // Only globally routable IPv6; exclude transition and documentation networks.
    return (0, node_net_1.isIP)(ip) === 6 && /^[23]/.test(ip) && !/^2001:(?:db8:|0:|2:)/.test(ip) && !ip.startsWith('2002:');
};
exports.isPublicAddress = isPublicAddress;
const resolvePublicUrl = async (input) => {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new Error('Invalid upstream URL');
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    // 1. 若直接指定 IP，严格校验是否为公网地址
    if ((0, node_net_1.isIP)(hostname)) {
        if (!(0, exports.isPublicAddress)(hostname)) {
            throw Object.assign(new Error('Private upstream addresses are not allowed'), {
                code: 'ERR_PRIVATE_UPSTREAM', hostname, addresses: [hostname],
            });
        }
        return { url, address: hostname, family: (0, node_net_1.isIP)(hostname) };
    }
    // 2. 优先走系统 DNS，只要包含有效公网 IP 即放行（避免双栈/多记录中混入非公网地址导致整体误杀）
    const sysAddresses = await (0, promises_1.lookup)(hostname, { all: true }).catch(() => []);
    const publicAddresses = sysAddresses.filter(item => (0, exports.isPublicAddress)(item.address));
    if (publicAddresses.length > 0) {
        return { url, address: publicAddresses[0].address, family: publicAddresses[0].family };
    }
    // 3. 若系统 DNS 返回受限地址（如本机撤回代理残留的 127.155.x.x 或 Fake-IP 198.18.x.x），对非内网后缀域名使用公共 DNS 二次兜底解析
    if (!/^(?:localhost|.*\.local|.*\.lan|.*\.internal|.*\.home|.*\.corp)$/i.test(hostname) && hostname.includes('.')) {
        const ipv4List = await fallbackResolver.resolve4(hostname).catch(() => []);
        const validIpv4 = ipv4List.find(ip => (0, exports.isPublicAddress)(ip));
        if (validIpv4) {
            return { url, address: validIpv4, family: 4 };
        }
        const ipv6List = await fallbackResolver.resolve6(hostname).catch(() => []);
        const validIpv6 = ipv6List.find(ip => (0, exports.isPublicAddress)(ip));
        if (validIpv6) {
            return { url, address: validIpv6, family: 6 };
        }
    }
    throw Object.assign(new Error('Private upstream addresses are not allowed'), {
        code: 'ERR_PRIVATE_UPSTREAM', hostname, addresses: sysAddresses.map(item => item.address),
    });
};
exports.resolvePublicUrl = resolvePublicUrl;
// Artwork embedded by the download proxy must obey the same network boundary as audio.
const fetchPublicBuffer = async (input, maxBytes = 10 * 1024 * 1024, redirects = 0) => {
    if (redirects > 5)
        throw new Error('Too many redirects');
    const { url, address, family } = await (0, exports.resolvePublicUrl)(input);
    return new Promise((resolve, reject) => {
        const client = url.protocol === 'https:' ? node_https_1.default : node_http_1.default;
        const request = client.get(url, {
            agent: false,
            lookup: ((_host, options, callback) => options.all
                ? callback(null, [{ address, family }]) : callback(null, address, family)),
        }, response => {
            if ([301, 302, 303, 307, 308].includes(response.statusCode || 0) && response.headers.location) {
                clearTimeout(timer);
                response.destroy();
                (0, exports.fetchPublicBuffer)(new URL(response.headers.location, url).href, maxBytes, redirects + 1).then(resolve, reject);
                return;
            }
            if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
                response.destroy();
                clearTimeout(timer);
                reject(new Error('Artwork fetch failed'));
                return;
            }
            const chunks = [];
            let received = 0;
            response.on('data', (chunk) => {
                received += chunk.length;
                if (received > maxBytes)
                    request.destroy(new Error('Artwork exceeds size limit'));
                else
                    chunks.push(chunk);
            });
            response.once('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks)); });
            response.once('error', error => { clearTimeout(timer); reject(error); });
        });
        const timer = setTimeout(() => request.destroy(new Error('Artwork request timeout')), 30000);
        request.once('error', error => { clearTimeout(timer); reject(error); });
    });
};
exports.fetchPublicBuffer = fetchPublicBuffer;
