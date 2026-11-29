import { matchingEpisode } from './playback-episode';

const line = (labels: string[], source: string) => ({
  episodes_titles: labels,
  episodes: labels.map((_, i) => source + '/' + i),
});

test('keeps upper, lower and extra editions distinct when the index moves', () => {
  const a = line(['第5期加更下', '第6期上', '第6期下'], 'a');
  const b = line(['第6期上', '第6期下'], 'b');
  expect(matchingEpisode(a, b, 1)).toBe(0);
  expect(matchingEpisode(a, b, 0)).toBe(-1);
});
test('recognizes the same named prelude with a date prefix', () => {
  const a = line(['第20241019期出发前上', '第20241024期出发前下'], 'a');
  expect(matchingEpisode(a, line(['出发团出发前下集','出发团出发前上集'], 'b'), 0)).toBe(1);
});
test('does not resume a different special or an ambiguous label', () => {
  expect(matchingEpisode(line(['游戏特辑','游戏特辑'], 'a'), line(['游戏特辑','特辑'], 'b'), 1)).toBe(-1);
  expect(matchingEpisode(line(['第6期上','第6期下'], 'a'), line(['第6期上','第6期上'], 'b'), 0)).toBe(-1);
});
