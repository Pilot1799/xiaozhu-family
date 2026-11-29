import 'server-only';
import {readFile} from 'fs/promises';
import path from 'path';
import {CatalogItem, catalogBoards} from './pig-catalog';

const home = process.env.HOME_CACHE_FILE || '/var/lib/moontvplus/home-cache.json';
const root = path.dirname(home);
const selected = catalogBoards.slice(0, 8);

async function readJson<T>(filename: string): Promise<T | undefined> {
  try { return JSON.parse(await readFile(filename, 'utf8')); }
  catch { return undefined; }
}

async function readHome() {
  const [legacy, snapshot] = await Promise.all([
    readJson<{items: (CatalogItem & {category?: string})[]; updatedAt?: string}>(home),
    readJson<Record<string, CatalogItem[]>>(path.join(root, 'home-boards.json')),
  ]);
  const boards = await Promise.all(selected.map(async board => {
    let items = snapshot?.[board.key];
    if (!items?.length) {
      const page = await readJson<{items: CatalogItem[]}>(path.join(root, 'catalog', board.key + '-1.json'));
      items = page?.items?.length ? page.items : legacy?.items?.filter(v => v.category === board.title);
    }
    return {...board, items: (items || []).slice(0, 12)};
  }));
  return {updatedAt: legacy?.updatedAt, items: legacy?.items || [], boards};
}

let memo: {expires: number; value: ReturnType<typeof readHome>} | undefined;
export function homeSnapshot() {
  if (!memo || memo.expires <= Date.now()) {
    memo = {expires: Date.now() + 30_000, value: readHome()};
  }
  return memo.value;
}
