/** @type {import('next').NextConfig} */
/* eslint-disable @typescript-eslint/no-var-requires */

const { PHASE_DEVELOPMENT_SERVER } = require('next/constants');
const fs = require('fs');
const path = require('path');

// 家庭版：仅本机 standalone 构建，云平台（Cloudflare/EdgeOne）分支已整体移除。

const optimizedPackageImports = [
  '@dnd-kit/core',
  '@dnd-kit/modifiers',
  '@dnd-kit/sortable',
  '@dnd-kit/utilities',
  '@heroicons/react',
  'lucide-react',
  'react-icons',
];

const createNextConfig = (phase) => {
  const isDevelopment = phase === PHASE_DEVELOPMENT_SERVER || process.env.NODE_ENV === 'development';

  const nextConfig = {
  output: 'standalone',
  eslint: {
    dirs: ['src'],
    // 在生产构建时忽略 ESLint 错误
    ignoreDuringBuilds: true,
  },

  reactStrictMode: false,
  swcMinify: true,

  // OpenNext/esbuild 使用 workerd condition 解析依赖。
  // @libsql/* 等包有 workerd 专用入口（如 web.cjs），Next NFT 默认只追踪 node 入口，
  // 导致 .open-next 里缺少 web.cjs 并报 Could not resolve "@libsql/isomorphic-ws"。
  // 声明为 server external 后，OpenNext 会完整拷贝这些包并应用 workerd 导出。
  // 参见: https://opennext.js.org/cloudflare/howtos/workerd
  serverExternalPackages: [
    '@libsql/client',
    '@libsql/hrana-client',
    '@libsql/isomorphic-ws',
    '@libsql/isomorphic-fetch',
    'libsql',
  ],

  experimental: {
    instrumentationHook: process.env.NODE_ENV === 'production',
    optimizePackageImports: optimizedPackageImports,
    webpackBuildWorker: true,
    cpus: 2,
    // Next 14.2 仍可能读取此字段；与 serverExternalPackages 保持一致
    serverComponentsExternalPackages: [
      '@libsql/client',
      '@libsql/hrana-client',
      '@libsql/isomorphic-ws',
      '@libsql/isomorphic-fetch',
      'libsql',
    ],
  },

  // Uncoment to add domain whitelist
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
      {
        protocol: 'http',
        hostname: '**',
      },
    ],
  },

  webpack(config, { isServer }) {
    if (!isServer) {
      // libbitsub（PGS 位图字幕渲染器）不经 webpack 打包：其 wasm 胶水（pkg/libbitsub.js）
      // 是纯 ESM，被 new URL() 引用时 webpack 会原样输出为静态资源，Next 的 swc 压缩器
      // 按 script 模式解析会报 "export cannot be used outside of module code"。
      // 改为把包原样拷到 public/libbitsub/，运行时用 import(/* webpackIgnore: true */ ...)
      // 让浏览器原生加载其 ESM 模块图（play/page.tsx 的 ensureBitsubRenderer）。
      const libbitsubSource = path.join(__dirname, 'node_modules', 'libbitsub');
      const libbitsubTarget = path.join(__dirname, 'public', 'libbitsub');
      for (const dir of ['dist', 'pkg']) {
        fs.cpSync(path.join(libbitsubSource, dir), path.join(libbitsubTarget, dir), {
          recursive: true,
          filter: (source) => !/\.(d\.ts|map)$/.test(source),
        });
      }
      // dist/ 是面向 bundler 的输出，相对导入不带 .js 扩展名（如 from './wrapper'、
      // import('../../pkg/libbitsub')）；浏览器原生 ESM 不做扩展名补全会 404，
      // 拷贝后统一改写成带 .js 的形式。
      const rewriteLibbitsubImports = (dir) => {
        for (const name of fs.readdirSync(dir)) {
          const file = path.join(dir, name);
          const stat = fs.statSync(file);
          if (stat.isDirectory()) {
            rewriteLibbitsubImports(file);
          } else if (name.endsWith('.js')) {
            const source = fs.readFileSync(file, 'utf8');
            const rewritten = source
              .replace(
                /(from\s*)(['"])(\.\.?\/[^'"]+)\2/g,
                (m, pre, quote, spec) =>
                  /\.[a-z]+$/i.test(spec) ? m : `${pre}${quote}${spec}.js${quote}`
              )
              .replace(
                /(import\(\s*)(['"])(\.\.?\/[^'"]+)\2/g,
                (m, pre, quote, spec) =>
                  /\.[a-z]+$/i.test(spec) ? m : `${pre}${quote}${spec}.js${quote}`
              );
            if (rewritten !== source) fs.writeFileSync(file, rewritten);
          }
        }
      };
      rewriteLibbitsubImports(path.join(libbitsubTarget, 'dist'));
    }

    // Grab the existing rule that handles SVG imports
    const fileLoaderRule = config.module.rules.find((rule) =>
      rule.test?.test?.('.svg')
    );

    config.module.rules.push(
      // Reapply the existing rule, but only for svg imports ending in ?url
      {
        ...fileLoaderRule,
        test: /\.svg$/i,
        resourceQuery: /url/, // *.svg?url
      },
      // Convert all other *.svg imports to React components
      {
        test: /\.svg$/i,
        issuer: { not: /\.(css|scss|sass)$/ },
        resourceQuery: { not: /url/ }, // exclude if *.svg?url
        loader: '@svgr/webpack',
        options: {
          dimensions: false,
          titleProp: true,
        },
      }
    );

    // Modify the file loader rule to ignore *.svg, since we have it handled now.
    fileLoaderRule.exclude = /\.svg$/i;

    config.resolve.fallback = {
      ...config.resolve.fallback,
      net: false,
      tls: false,
      crypto: false,
    };


    // Exclude better-sqlite3, D1, Postgres, and Turso modules from client-side bundle
    if (!isServer) {
      config.externals = config.externals || [];
      config.externals.push({
        'better-sqlite3': 'commonjs better-sqlite3',
        '@vercel/postgres': 'commonjs @vercel/postgres',
        'pg': 'commonjs pg',
        '@libsql/client': 'commonjs @libsql/client',
        // db.ts 的 node:sqlite/fs/path 只在服务端执行（客户端 d1 分支先抛错），
        // 声明为外部依赖避免打进浏览器包。
        'fs': 'commonjs fs',
        'path': 'commonjs path',
        'node:sqlite': 'commonjs node:sqlite',
      });

      config.resolve.alias = {
        ...config.resolve.alias,
        'better-sqlite3': false,
        '@/lib/d1.db': false,
        '@/lib/d1-adapter': false,
        '@/lib/sqlite-adapter': false,
        '@/lib/postgres.db': false,
        '@/lib/postgres-adapter': false,
        '@/lib/turso-adapter': false,
        '@/lib/redis.db': false,
        '@/lib/kvrocks.db': false,
        '@/lib/upstash.db': false,
      };
    }

    return config;
  },
};

  // next-pwa runs an additional webpack pass that is not needed for the
  // Cloudflare/OpenNext worker bundle and can make Cloudflare builds fail with
  // a generic "Build failed because of webpack errors" message.
  if (isDevelopment) {
    return nextConfig;
  }

  const withPWA = require('next-pwa')({
    dest: 'public',
    register: true,
    skipWaiting: true,
    importScripts: ['/push-sw.js'],
    cacheStartUrl: false,
    dynamicStartUrl: false,
    // Only the public shell is required on install. Other chunks are fetched
    // on demand. The standalone server never serves private build manifests.
    buildExcludes: [() => true],
    additionalManifestEntries: [
      'manifest.json', 'apple-touch-icon.png', 'icons/pig-192.png',
      'icons/pig-512.png', 'icons/pig-maskable-512.png',
      'pig-music/interface-v1.css', 'pig-music/player.min.js',
    ].map(file => ({
      url: '/' + file,
      revision: require('crypto').createHash('md5')
        .update(fs.readFileSync(path.join(__dirname, 'public', file))).digest('hex'),
    })),
    runtimeCaching: [
      { urlPattern: ({ request }) => request.mode === 'navigate', handler: 'NetworkOnly' },
      {
        urlPattern: ({url}) => url.origin === self.location.origin && url.pathname.startsWith('/_next/static/'),
        handler: 'CacheFirst',
        options: {cacheName:'pig-ui-chunks-v1', expiration:{maxEntries:80,maxAgeSeconds:1209600}},
      },
    ],
  });

  return withPWA(nextConfig);
};

module.exports = createNextConfig;
