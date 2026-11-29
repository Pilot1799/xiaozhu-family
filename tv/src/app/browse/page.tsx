import BrowseCatalog from '@/components/BrowseCatalog';
import {catalogBoards} from '@/lib/pig-catalog';
import {firstCatalogPage} from '@/lib/pig-catalog.server';

export const dynamic = 'force-dynamic';

export default async function BrowsePage({searchParams}: {searchParams: {board?: string}}) {
  const board = catalogBoards.find(item => item.key === searchParams.board) || catalogBoards[0];
  const initial = await firstCatalogPage(board.key);
  return <BrowseCatalog key={board.key} boardKey={board.key} initial={initial} />;
}
