"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getBuildInfo = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
/** Package version is authoritative; the generated public config identifies the source build. */
const getBuildInfo = (staticPath, packagePath = node_path_1.default.resolve(__dirname, '../../../package.json')) => {
    let version = 'unknown';
    let buildHash = 'unknown';
    let staticVersion = '';
    try {
        const content = node_fs_1.default.readFileSync(node_path_1.default.join(staticPath, 'js/config.js'), 'utf8');
        staticVersion = content.match(/\bversion['"]?\s*:\s*['"]([^'"]+)['"]/)?.[1] || '';
        buildHash = content.match(/\bbuildHash['"]?\s*:\s*['"]([a-f0-9]{7,64})['"]/i)?.[1] || 'unknown';
    }
    catch { }
    try {
        const pkg = JSON.parse(node_fs_1.default.readFileSync(packagePath, 'utf8'));
        if (typeof pkg.version === 'string' && pkg.version.trim())
            version = pkg.version.trim();
    }
    catch { }
    if (version === 'unknown')
        version = staticVersion || version;
    if (version !== 'unknown')
        version = 'v' + version.replace(/^v/i, '');
    return { version, buildHash };
};
exports.getBuildInfo = getBuildInfo;
