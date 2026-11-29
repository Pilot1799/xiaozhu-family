import { createHash } from 'crypto';
import { NextResponse } from 'next/server';
import { readCatalogCover } from '@/lib/pig-cover.server';

export const runtime = 'nodejs';

// OrionTV wraps every poster in this URL. Only already registered catalog
// covers can be fetched by the server; other image URLs remain client-direct.
export async function GET(request: Request) {
  const input = new URL(request.url).searchParams.get('url') || '';
  if (!input || input.length > 2048) return new NextResponse(null, {status:400});
  let id: string | undefined;
  try {
    const base = new URL(request.url).origin;
    const url = new URL(input, base);
    if (url.username || url.password || url.port) throw new Error('Invalid URL');
    if (url.origin === base && url.pathname === '/api/home-cover') {
      const value = url.searchParams.get('id') || '';
      if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('Invalid cover');
      id = value;
    } else if (url.protocol === 'https:' && url.hostname.endsWith('.doubanio.com')) {
      id = createHash('sha256').update(url.href).digest('hex');
    } else {
      // No stream, playlist, arbitrary server fetch, or local-network redirect.
      if (!/^https?:$/.test(url.protocol) || !/\.(?:jpg|jpeg|png|webp|avif)$/i.test(url.pathname) ||
          !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(url.hostname) ||
          /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(url.hostname)) throw new Error('Invalid image');
      return NextResponse.redirect(url, {status:302, headers:{'Cache-Control':'private, max-age=300'}});
    }
    const data = await readCatalogCover(id);
    return new NextResponse(data, {headers:{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff'}});
  } catch {
    return new NextResponse(null, {status:404});
  }
}
