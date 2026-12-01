-- Only advance a bundled address if both copies still have the original value.
-- Keep disabled, deleted, owner-edited, and third-party entries untouched.
BEGIN IMMEDIATE;

CREATE TEMP TABLE family_film_upgrade (
  step INTEGER PRIMARY KEY, source_index INTEGER NOT NULL, site_path TEXT NOT NULL, new_api TEXT NOT NULL
);

WITH defaults(source_key, old_api, new_api) AS (
  VALUES
    ('ffzy', 'https://cj.ffzyapi.com/api.php/provide/vod/at/json', 'https://api.ffzyapi.com/api.php/provide/vod'),
    ('baofeng', 'https://bfzyapi.com/api.php/provide/vod/at/json', 'https://apibfzy.com/api.php/provide/vod'),
    ('guangsu', 'https://api.guangsuapi.com/api.php/provide/vod/at/json', 'https://api.guangsuapi.com/api.php/provide/vod'),
    ('xinlang', 'https://api.xinlangapi.com/xinlangapi.php/provide/vod/at/json', 'https://api.xinlangapi.me/xinlangapi.php/provide/vod/at/json'),
    ('lzi', 'https://cj.lziapi.com/api.php/provide/vod/at/json', 'https://lzzyapi.com/api.php/provide/vod'),
    ('dytt', 'https://caiji.dyttzyapi.com/api.php/provide/vod/at/json', 'https://beiyong.dyttzyapi.com/api.php/provide/vod')
), saved AS (
  SELECT config, json_extract(config, '$.ConfigFile') AS file FROM admin_config WHERE id=1 AND json_valid(config)
)
INSERT INTO family_film_upgrade(source_index, site_path, new_api)
SELECT src.key, '$.api_site.' || d.source_key || '.api', d.new_api
FROM saved, json_each(saved.config, '$.SourceConfig') AS src
JOIN defaults d ON d.source_key = json_extract(src.value, '$.key')
WHERE coalesce(json_extract(src.value, '$.disabled'), 0)=0
  AND json_extract(src.value, '$.api')=d.old_api
  AND json_extract(CASE WHEN json_valid(saved.file) THEN saved.file ELSE '{}' END,
                   '$.api_site.' || d.source_key || '.api')=d.old_api
ORDER BY src.key;

WITH RECURSIVE updated(step, config, file) AS (
  SELECT 0, config, json_extract(config, '$.ConfigFile') FROM admin_config WHERE id=1
  UNION ALL
  SELECT next.step,
         json_set(updated.config, '$.SourceConfig[' || next.source_index || '].api', next.new_api),
         json_set(updated.file, next.site_path, next.new_api)
  FROM updated JOIN family_film_upgrade AS next ON next.step=updated.step+1
)
UPDATE admin_config SET
  config=(SELECT json_set(config, '$.ConfigFile', file || '') FROM updated ORDER BY step DESC LIMIT 1),
  updated_at=CAST(strftime('%s','now') AS INTEGER)*1000
WHERE id=1 AND EXISTS (SELECT 1 FROM family_film_upgrade);

DROP TABLE family_film_upgrade;
COMMIT;
