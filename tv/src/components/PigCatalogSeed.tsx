import {homeSnapshot} from '@/lib/pig-home.server';

export default async function PigCatalogSeed({preload = false}: {preload?: boolean}) {
  const {boards} = await homeSnapshot();
  if (!boards.some(board => board.items.length)) return null;
  const first = boards[0]?.items[0]?.cover;
  const payload = JSON.stringify({boards, at: Date.now()}).replace(/</g, '\\u003c');
  return <>
    {preload && first?.startsWith('/member-assets/catalog-art/') && <link rel="preload" as="image" href={first} />}
    <script type="application/json" id="pig-home-snapshot" dangerouslySetInnerHTML={{__html: payload}} />
  </>;
}
