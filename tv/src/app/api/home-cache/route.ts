import {NextResponse} from 'next/server';
import {homeSnapshot} from '@/lib/pig-home.server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const snapshot = await homeSnapshot();
  const ready = snapshot.boards.some(board => board.items.length);
  return NextResponse.json(snapshot, {status: ready ? 200 : 503, headers: {
    'Cache-Control': ready ? 'private, max-age=300' : 'no-store', Vary: 'Cookie',
  }});
}
