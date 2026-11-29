// 2026-11-15: first two tracks of every Kuwo chart audited; 18 charts returned
// the same membership announcement. Keep this policy before metadata caching.
const suspendedKuwo = new Set(['93', '17', '16', '158', '292', '290', '286', '283', '187', '104', '106', '49', '180', '13', '164', '246', '265', '15']);
export function chartUnavailable(source, id, name = '') {
  return source === 'kw' && suspendedKuwo.has(String(id)) || /抖音热歌|铃声/.test(name);
}
export function filterChartResponse(source, data) {
  const filter = rows => rows.filter(row => !chartUnavailable(source, row.bangid, row.name));
  return Array.isArray(data) ? filter(data) : {
    ...data,
    list: filter(data.list || [])
  };
}
