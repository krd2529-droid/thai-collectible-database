UPDATE catalog_items
SET payload_json = json_set(payload_json, '$.seriesGroup', 'IRON-BLOODED ORPHANS'),
    updated_at = CURRENT_TIMESTAMP
WHERE UPPER(COALESCE(NULLIF(line, ''), grade)) = 'MG'
  AND LOWER(COALESCE(json_extract(payload_json, '$.seriesGroup'), '')) IN (
    'mobile suit gundam: iron-blooded orphans',
    'mobile suit gundam iron-blooded orphans',
    'iron blooded orphans'
  );
