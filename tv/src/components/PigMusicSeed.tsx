import 'server-only';
import { get, type IncomingMessage } from 'node:http';
import { cookies } from 'next/headers';
import { sessionName } from '@/lib/pig-sso';

export default async function PigMusicSeed() {
  const token = cookies().get(sessionName)?.value;
  if (!token) return null;

  try {
    // The embedded music endpoint validates the forwarded TV session cookie.
    // Connect only to the internal music service, and forward only its SSO cookie.
    const musicInternal = process.env.MUSIC_INTERNAL_URL || 'http://127.0.0.1:18790';
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      get(musicInternal + '/listen-api/pig/library?bootstrap=1', {
        headers: { Cookie: sessionName + '=' + encodeURIComponent(token) },
        signal: AbortSignal.timeout(1800),
      }, resolve).once('error', reject);
    });
    if (response.statusCode !== 200) {
      response.resume();
      return null;
    }

    response.setEncoding('utf8');
    let body = '';
    for await (const chunk of response) body += chunk;
    const { viewer, lists } = JSON.parse(body);
    if (!viewer || !Array.isArray(lists)) return null;
    const seed = JSON.stringify({ status: 200, data: { viewer, lists } }).replace(/</g, '\\u003c');
    return <script type='application/json' id='pig-music-seed' dangerouslySetInnerHTML={{__html: seed}} />;
  } catch {
    return null;
  }
}
