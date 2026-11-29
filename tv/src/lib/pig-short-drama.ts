export const shortDramaCategories = [
  ['all', '全部'], ['romance', '言情甜宠'], ['counter', '逆袭爽剧'],
  ['travel', '穿越年代'], ['rebirth', '重生逆转'], ['fantasy', '古装仙侠'],
  ['city', '现代都市'], ['mystery', '悬疑脑洞'], ['anime', '漫剧'],
] as const;
export type ShortDramaItem = { key: string; title: string; cover: string; year: string; remarks: string; updated: number; categories: string[]; source: string; id: string };
export type ShortDramaPage = { items: ShortDramaItem[]; total: number; hasMore: boolean; updatedAt: string; categories: { key: string; name: string; count: number }[] };
export function selectShortDramaPage(items: ShortDramaItem[], category: string, page: number, ranking: boolean) {
  if (!shortDramaCategories.some(([key]) => key === category) || !Number.isInteger(page) || page < 1 || page > 40) throw new Error('Invalid short-drama page');
  let selected = items.filter(item => category === 'all' || item.categories.includes(category));
  selected = [...selected].sort((a,b) => b.updated-a.updated || a.key.localeCompare(b.key));
  if (ranking) selected = selected.slice(0,100);
  return { items: selected.slice((page-1)*30,page*30), total: selected.length, hasMore: page*30 < selected.length };
}
