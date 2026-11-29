/** A CMS often puts an HTML player before an equally long direct media line. */
export function selectCmsEpisodes(value: string | undefined, requireDirect = false) {
  let best = { episodes: [] as string[], titles: [] as string[] };
  let bestDirect = false;
  for (const line of (value || '').split('$$$')) {
    const pairs = line.split('#').map(entry => {
      const dollar = entry.indexOf('$');
      if (dollar < 0) return null;
      const title = entry.slice(0,dollar).trim(), url = entry.slice(dollar+1).trim();
      try {
        const parsed = new URL(url);
        if (!['http:','https:'].includes(parsed.protocol)) return null;
        // Inspect the path, not an embedded media URL inside a player query.
        const direct = /\.(m3u8|mp4|m4v|webm|mov|mpd|flv|ts)$/i.test(parsed.pathname);
        return { title, url, direct };
      } catch { return null; }
    }).filter((pair): pair is {title:string;url:string;direct:boolean} => pair !== null);
    const media = pairs.filter(pair => pair.direct);
    const direct = media.length > 0;
    const chosen = direct ? media : requireDirect ? [] : pairs;
    if ((direct && !bestDirect) || (direct === bestDirect && chosen.length > best.episodes.length)) {
      bestDirect = direct;
      best = { episodes: chosen.map(pair => pair.url), titles: chosen.map(pair => pair.title) };
    }
  }
  return best;
}
