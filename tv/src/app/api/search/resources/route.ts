/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getAvailableApiSites } from '@/lib/config';
import { listEnabledSourceScripts } from '@/lib/source-script';
import { getAuthInfoFromCookie } from '@/lib/auth';

export const runtime = 'nodejs';

// OrionTV 兼容接口
export async function GET(request: NextRequest) {
  const auth = getAuthInfoFromCookie(request);
  if (!auth?.username) return NextResponse.json({error:'Unauthorized'}, {status:401});
  try {
    const apiSites = await getAvailableApiSites(auth.username);
    const scriptSites = (await listEnabledSourceScripts()).map((item) => ({
      key: item.key,
      name: item.name,
      script: true,
    }));

    return NextResponse.json([...apiSites.map(({key,name,api})=>({key,name,api})), ...scriptSites], {headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    return NextResponse.json({ error: '获取资源失败' }, { status: 500 });
  }
}
