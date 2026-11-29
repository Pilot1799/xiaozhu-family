type EpisodeList = { episodes: string[]; episodes_titles?: string[] };

function episodeKey(label: string) {
  const text=label.normalize('NFKC').toLowerCase().replace(/\s+/g,'')
    .replace(/[（(]([上中下])[）)]/g,'$1').replace(/([上下])集$/,'$1');
  const prelude=/^(?:第?20\d{6}期?)?(?:出发团)?出发前([上下])$/.exec(text);
  if(prelude)return '出发前'+prelude[1];
  return text.replace(/(20\d{2})[-./年](\d{1,2})[-./月](\d{1,2})日?/g,
    (_,year,month,day)=>year+month.padStart(2,'0')+day.padStart(2,'0'))
    .replace(/^第?(20\d{6})期?/, '$1').replace(/^第0*(\d+)(集|期|话)/, '$1$2')
    .replace(/^(?:ep|episode)0*(\d+)$/, '$1集');
}

export function matchLabel(label: string, next: EpisodeList): number {
  const key=episodeKey(label);
  if(!key)return -1;
  const indices=(next.episodes_titles || []).flatMap((s,i)=>episodeKey(s)===key && next.episodes[i] ? [i] : []);
  return indices.length===1 ? indices[0] : -1;
}

export function matchingEpisode(current: EpisodeList, next: EpisodeList, index: number): number {
  if (!current.episodes[index]) return -1;
  const sameUrl=next.episodes.indexOf(current.episodes[index]);
  if(sameUrl>=0)return sameUrl;
  const label=current.episodes_titles?.[index] || '';
  if(current.episodes.length===1 && next.episodes.length===1 && (!label || !next.episodes_titles?.[0] || /^(?:正片|HD|高清|第0?1集|完整版)$/i.test(label) && /^(?:正片|HD|高清|第0?1集|完整版)$/i.test(next.episodes_titles[0])))return 0;
  return matchLabel(label,current)===index ? matchLabel(label,next) : -1;
}
