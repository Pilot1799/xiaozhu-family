import { selectCmsEpisodes } from './cms-episodes';
test('selects real HLS over equal-length HTML player line',()=>{
  expect(selectCmsEpisodes('全集$https://v.gsuus.com/play/id$$$全集$https://v.gsuus.com/play/id/index.m3u8',true)).toEqual({episodes:['https://v.gsuus.com/play/id/index.m3u8'],titles:['全集']});
});
test('does not let a longer HTML line beat direct video',()=>{
  expect(selectCmsEpisodes('1$https://host/play/a#2$https://host/play/b$$$全集$https://host/full.mp4?token=a$b',true).episodes).toEqual(['https://host/full.mp4?token=a$b']);
});
test('keeps episodes in source order and never concatenates duplicate lines',()=>{
  const result=selectCmsEpisodes('1$https://host/1.m3u8#2$https://host/2.m3u8$$$1$https://backup/1.m3u8');
  expect(result.episodes).toEqual(['https://host/1.m3u8','https://host/2.m3u8']);
});
test('recognizes MP4 and WebM while rejecting player query wrappers and non-http URLs',()=>{
  expect(selectCmsEpisodes('全集$https://host/player?url=https://cdn/video.m3u8',true).episodes).toEqual([]);
  expect(selectCmsEpisodes('全集$javascript:alert(1)',true).episodes).toEqual([]);
  expect(selectCmsEpisodes('全集$https://host/video.webm',true).episodes).toHaveLength(1);
});
test('retains extensionless compatibility outside direct-only deployments',()=>{
  expect(selectCmsEpisodes('全集$https://host/video/123').episodes).toHaveLength(1);
});
