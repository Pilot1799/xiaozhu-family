/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFile } from 'node:fs/promises';
import { NextRequest, NextResponse } from 'next/server';

import { db } from '@/lib/db';
import { getConfig, clearConfigCache } from '@/lib/config';
export const dynamic = 'force-dynamic';

export const runtime = 'nodejs';

// 家庭版机主后台（accounts 服务）专用的影视源内部接口：只认服务令牌 KAN_ACCESS_TOKEN，
// 不走浏览器会话。GET 回源列表 + 自动更新状态；POST 按 key 开关某个源。
function authorized(request: NextRequest): boolean {
  const token = process.env.KAN_ACCESS_TOKEN || '';
  return !!token && request.headers.get('authorization') === 'Bearer ' + token;
}

async function refreshStatus(): Promise<any> {
  const dir = process.env.MEDIA_STATE || '/data/catalog';
  try {
    const raw = await readFile(dir + '/film-sources/status.json', 'utf8');
    const report = JSON.parse(raw);
    return {
      checkedAt: report.checked || null,
      changes: report.changes || 0,
      sources: report.sources || {},
    };
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: '服务未授权' }, { status: 401 });
  const config = await getConfig();
  const sources = (config?.SourceConfig || []).map((s: any) => ({
    key: s.key,
    name: s.name,
    api: s.api,
    enabled: !s.disabled,
  }));
  return NextResponse.json({ sources, refresh: await refreshStatus() });
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: '服务未授权' }, { status: 401 });
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: '请求格式无效' }, { status: 400 });
  }
  const key = typeof body?.key === 'string' ? body.key : '';
  const enabled = body?.enabled === true;
  if (!key) return NextResponse.json({ error: '缺少源标识' }, { status: 400 });
  const config = await getConfig();
  if (!config) return NextResponse.json({ error: '影视配置不存在' }, { status: 404 });
  const target = (config.SourceConfig || []).find((s: any) => s.key === key);
  if (!target) return NextResponse.json({ error: '没有这个影视源' }, { status: 404 });
  target.disabled = !enabled;
  await db.saveAdminConfig(config);
  await clearConfigCache();
  return NextResponse.json({ key, enabled });
}
