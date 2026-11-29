import { NextRequest, NextResponse } from 'next/server';
import { catalogPage, withPublishedPosters } from '@/lib/pig-catalog.server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get('board') || 'movie-hot';
  const page = Number(request.nextUrl.searchParams.get('page') || 1);
  try {
    const result = await withPublishedPosters(await catalogPage(key, page));
    return NextResponse.json(result, {headers: {'Cache-Control': 'private, max-age=300'}});
  }
  catch (error) { return NextResponse.json({ error: error instanceof Error && error.message === 'Invalid catalog page' ? '分类或页码无效' : '榜单暂未更新，请稍后重试', items: [] }, { status: error instanceof Error && error.message === 'Invalid catalog page' ? 400 : 503 }); }
}
