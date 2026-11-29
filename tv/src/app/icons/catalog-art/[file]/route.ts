import {readFile} from 'fs/promises';
import path from 'path';
import {NextRequest, NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, {params}: {params: {file: string}}) {
  const missing = () => new NextResponse(null, {status: 404, headers: {'Cache-Control': 'no-store'}});
  if (!/^[a-f0-9]{64}\.jpg$/.test(params.file)) return missing();
  const root = path.dirname(process.env.HOME_CACHE_FILE || '/var/lib/moontvplus/home-cache.json');
  try {
    const bytes = await readFile(path.join(root, 'catalog-art', params.file));
    return new NextResponse(bytes, {headers: {
      'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=604800, immutable',
      'X-Content-Type-Options': 'nosniff',
    }});
  } catch { return missing(); }
}
