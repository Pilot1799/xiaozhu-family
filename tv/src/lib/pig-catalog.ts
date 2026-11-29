export type CatalogItem = { id: string; title: string; cover: string; posterSheet?: {src: string; slot: number}; rate: string; year?: string };
export const catalogBoards = [
  { key: 'movie-hot', title: '热门电影', type: 'movie', tag: '热门', sort: 'recommend', caption: '今晚的好片，由你来选' },
  { key: 'tv-hot', title: '热门剧集', type: 'tv', tag: '热门', sort: 'recommend', caption: '好故事，慢慢追' },
  { key: 'show', title: '综艺', type: 'tv', tag: '综艺', sort: 'recommend', caption: '给生活加一点笑声' },
  { key: 'anime', title: '动漫', type: 'tv', tag: '日本动画', sort: 'recommend', caption: '想象力没有边界' },
  { key: 'movie-rated', title: '高分电影榜', type: 'movie', tag: '豆瓣高分', sort: 'rank', caption: '值得反复回味的作品' },
  { key: 'tv-rated', title: '高分剧集榜', type: 'tv', tag: '热门', sort: 'rank', caption: '口碑好剧，一集接一集' },
  { key: 'movie-new', title: '新片榜', type: 'movie', tag: '最新', sort: 'time', caption: '发现新上映的故事' },
  { key: 'movie-classic', title: '经典电影', type: 'movie', tag: '经典', sort: 'recommend', caption: '时间留下的好电影' },
  { key: 'movie-cn', title: '华语电影', type: 'movie', tag: '华语', sort: 'recommend', caption: '熟悉的语言，不同的人生' },
  { key: 'tv-cn', title: '国产剧', type: 'tv', tag: '国产剧', sort: 'recommend', caption: '烟火人间，尽在故事里' },
] as const;
