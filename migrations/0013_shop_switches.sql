CREATE TABLE IF NOT EXISTS shop_switches (
  feature TEXT PRIMARY KEY CHECK(feature IN ('cards','catalog')),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
);
