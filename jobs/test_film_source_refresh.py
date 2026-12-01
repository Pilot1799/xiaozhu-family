import unittest
from unittest.mock import patch
from film_source_refresh import brand, confirms, decide, endpoint, read_feed

API='https://one.example/api.php/provide/vod'
ALT='https://two.example/api.php/provide/vod'
SITE={'name':'360资源（可用接口）','api':API}
IDENTITY={'name':SITE['name'],'identity':{'17':'第一部','29':'第二部'}}


class SourceRefresh(unittest.TestCase):
    def test_legacy_paths(self):
        for path in ['/provide/vod','/api.php/provide/vod/at/json','/xinlangapi.php/provide/vod/at/json']:
            self.assertTrue(endpoint('https://origin.example'+path))
        self.assertFalse(endpoint('https://origin.example/other.json'))
        self.assertFalse(endpoint('http://origin.example/provide/vod'))

    def test_update_for_known_source_with_dead_current_even_if_still_listed(self):
        feeds=[('360',API),('360',ALT),('无尽',API.replace('one','ignored'))]
        self.assertEqual(decide(SITE,IDENTITY,feeds,lambda url,_:url==ALT,lambda _:False),('updated',ALT))
        self.assertEqual(decide(SITE,IDENTITY,feeds,lambda url,_:url==API),('listed_working',None))

    def test_empty_feed_unknown_and_unconfirmed_do_not_change_source(self):
        fail=lambda *_:False
        self.assertIsNone(decide(SITE,IDENTITY,[],fail,lambda _:False)[1])
        self.assertIsNone(decide(SITE,IDENTITY,[('新站',ALT)],lambda *_: True)[1])
        self.assertIsNone(decide(SITE,IDENTITY,[('360',ALT)],fail,lambda _:False)[1])
        self.assertEqual(brand('🎬 360资源（可用接口）'),'360')

    def test_verified_official_address_is_checked_when_subscriptions_are_unavailable(self):
        identity = {**IDENTITY, 'official_apis': [ALT]}
        self.assertEqual(decide(SITE, identity, [], lambda url, _: url == ALT, lambda _: False), ('updated', ALT))
        self.assertIsNone(decide(SITE, identity, [], lambda *_: False, lambda _: False)[1])
        self.assertIsNone(decide(SITE, identity, [], lambda *_: False, lambda url: url == API)[1])

    def test_need_two_distinct_matching_ids_titles_and_direct_urls(self):
        rows=[{'vod_id':k,'vod_name':v,'vod_play_url':'正片$https://cdn.example/file.m3u8'}
              for k,v in IDENTITY['identity'].items()]
        def check(items):
            return confirms(ALT,IDENTITY['identity'],lambda _: {'list':items})
        self.assertTrue(check(rows))
        self.assertFalse(check([rows[0],rows[0]]))
        self.assertFalse(check([rows[0],dict(rows[1],vod_name='别的影片')]))
        self.assertFalse(check([rows[0],dict(rows[1],vod_play_url='正片$需要解析')]))

    def test_feed_ignores_live_and_flagged_entries(self):
        feed={'sources':[{'name':'已知资源','url':API},{'name':'其他','url':ALT,'isAdult':True}],
              'liveSources':[{'name':'直播','url':ALT}]}
        with patch('film_source_refresh.fetch_json',return_value=feed):
            self.assertEqual(read_feed('fixture')[1],[('已知',API)])


if __name__=='__main__':
    unittest.main()
