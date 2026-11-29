#!/usr/bin/env node
/* eslint-disable */
// 根据 NEXT_PUBLIC_SITE_NAME 动态生成 manifest.json

const fs = require('fs');
const path = require('path');

// 获取项目根目录
const projectRoot = path.resolve(__dirname, '..');
const publicDir = path.join(projectRoot, 'public');
const manifestPath = path.join(publicDir, 'manifest.json');

// 从环境变量获取站点名称
const siteName = process.env.NEXT_PUBLIC_SITE_NAME || '小猪家庭版';

// manifest.json 模板
// Apple 状态栏等配置应写在 HTML meta（layout appleWebApp），非标准 manifest 字段浏览器会忽略
const manifestTemplate = {
  id: '/',
  name: siteName,
  short_name: siteName,
  description: '音乐、影视与阅读，共用一个小猪账号',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#faf7ef',
  theme_color: '#61735b',
  icons: [
    {
      src: '/icons/pig-192.png',
      sizes: '192x192',
      type: 'image/png',
    },
    {
      src: '/icons/pig-256.png',
      sizes: '256x256',
      type: 'image/png',
    },
    {
      src: '/icons/pig-384.png',
      sizes: '384x384',
      type: 'image/png',
    },
    {
      src: '/icons/pig-512.png',
      sizes: '512x512',
      type: 'image/png',
    },
    {
      src: '/icons/pig-maskable-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
};

try {
  // 确保 public 目录存在
  if (!fs.existsSync(publicDir)) {
    fs.mkdirSync(publicDir, { recursive: true });
  }

  // 写入 manifest.json
  fs.writeFileSync(manifestPath, JSON.stringify(manifestTemplate, null, 2) + "\n");
  console.log(`✅ Generated manifest.json with site name: ${siteName}`);
} catch (error) {
  console.error('❌ Error generating manifest.json:', error);
  process.exit(1);
}
