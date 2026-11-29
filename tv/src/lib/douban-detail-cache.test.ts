import { getCachedDoubanDetail } from './douban-detail-cache';
import { fetchDoubanData } from './douban';
jest.mock('./douban', () => ({ fetchDoubanData: jest.fn() }));
const fetchDetail = fetchDoubanData as jest.Mock;
afterEach(() => { jest.restoreAllMocks(); fetchDetail.mockReset(); });
test('coalesces concurrent requests and caches successful metadata', async () => {
  const data = {id:'100',title:'A'}; fetchDetail.mockResolvedValue(data);
  const both = await Promise.all([getCachedDoubanDetail('100'),getCachedDoubanDetail('100')]);
  expect(both).toEqual([data,data]); await getCachedDoubanDetail('100'); expect(fetchDetail).toHaveBeenCalledTimes(1);
});
test('serves last-known-good metadata during upstream failure', async () => {
  const now=Date.now(); const clock=jest.spyOn(Date,'now').mockReturnValue(now);
  fetchDetail.mockResolvedValueOnce({id:'101',title:'B'}); await getCachedDoubanDetail('101');
  clock.mockReturnValue(now+7*3600000); fetchDetail.mockRejectedValue(new Error('upstream down'));
  expect((await getCachedDoubanDetail('101')).title).toBe('B');
  expect((await getCachedDoubanDetail('101')).title).toBe('B'); expect(fetchDetail).toHaveBeenCalledTimes(2);
});
test('backs off uncached failures instead of retrying every render', async () => {
  fetchDetail.mockRejectedValue(new Error('upstream down'));
  await expect(getCachedDoubanDetail('102')).rejects.toThrow();
  await expect(getCachedDoubanDetail('102')).rejects.toThrow(); expect(fetchDetail).toHaveBeenCalledTimes(1);
});
