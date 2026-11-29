import {readFile} from 'fs/promises';
import path from 'path';
import {NextResponse} from 'next/server';

export const dynamic = 'force-dynamic';

// Read over the private front-end link by the poster warm-up timer.
export async function GET() {
  const root = path.dirname(process.env.HOME_CACHE_FILE || '/var/lib/moontvplus/home-cache.json');
  try {
    const files = JSON.parse(await readFile(path.join(root, 'catalog-posters.json'), 'utf8'));
    const boards: Record<string, {posterSheet?: {src: string}}[]> = JSON.parse(await readFile(path.join(root, 'home-boards.json'), 'utf8'));
    const sheets = Object.values(boards).flat().flatMap(row => row.posterSheet ? [row.posterSheet.src] : []);
    return NextResponse.json(Array.from(new Set([...Object.values(files), ...sheets])), {headers: {'Cache-Control':'no-store'}});
  } catch {
    return new NextResponse(null, {status:503, headers:{'Cache-Control':'no-store'}});
  }
}
