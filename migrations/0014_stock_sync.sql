CREATE TABLE IF NOT EXISTS stock_devices (
 id TEXT PRIMARY KEY, label TEXT NOT NULL, pairing TEXT UNIQUE,
 expires INTEGER NOT NULL, token_hash TEXT UNIQUE, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS stock_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, operation TEXT NOT NULL UNIQUE,
 product TEXT NOT NULL, device TEXT NOT NULL, kind TEXT NOT NULL,
 qty INTEGER NOT NULL, remaining INTEGER NOT NULL, price INTEGER, cost INTEGER, fee INTEGER,
 at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_events_product ON stock_events(product,seq);
CREATE TRIGGER IF NOT EXISTS stock_event_adjust AFTER INSERT ON stock_events
WHEN NEW.kind IN ('sale','count') BEGIN
 UPDATE store_products SET stock_quantity=stock_quantity+NEW.qty,updated_at=CURRENT_TIMESTAMP
 WHERE id=NEW.product AND category='toys';
END;
CREATE TRIGGER IF NOT EXISTS stock_event_web AFTER UPDATE OF status ON store_orders
WHEN NEW.status='paid' AND OLD.status<>'paid' AND NEW.product_id GLOB 'sv-*' BEGIN
 INSERT INTO stock_events(operation,product,device,kind,qty,remaining,price,cost,fee,at)
 SELECT 'web-'||NEW.id,p.id,'web','web',-NEW.quantity,p.stock_quantity-
 COALESCE((SELECT SUM(quantity) FROM store_orders WHERE product_id=p.id AND status IN ('pending','payment_review')),0),
 NEW.unit_price_satang,NULLIF(p.cost_price_satang,0),0,CAST(strftime('%s','now') AS INTEGER)*1000
 FROM store_products p WHERE p.id=NEW.product_id AND p.category='toys';
END;