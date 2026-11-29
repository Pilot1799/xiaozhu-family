import { NextResponse } from 'next/server';

import { getCacheTime } from '@/lib/config';
import { getCachedDoubanDetail } from '@/lib/douban-detail-cache';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  // 获取参数
  const id = searchParams.get('id');

  // 验证参数
  if (!id || !/^\d{1,12}$/.test(id)) {
    return NextResponse.json(
      { error: '缺少必要参数: id' },
      { status: 400 }
    );
  }


  try {
    // 调用豆瓣 API
    const doubanData = await getCachedDoubanDetail(id);

    const cacheTime = await getCacheTime();
    return NextResponse.json(doubanData, {
      headers: {
        'Cache-Control': `public, max-age=${cacheTime}, s-maxage=${cacheTime}`,
        'CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
        'Vercel-CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
        'Netlify-Vary': 'query',
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: '补充资料暂未更新' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } }
    );
  }
}
