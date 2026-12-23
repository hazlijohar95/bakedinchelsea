-- Marina's cakes are 9", not 8", and the 6" size is gone. The menu's 8" prices move to 9" unchanged. 8" stays a size
-- she can price in the admin. SQLite can't alter a CHECK, so the table is rebuilt; nothing references it. Past orders
-- keep the size they were sold as in order_items.
CREATE TABLE product_prices_new (
  slug TEXT NOT NULL REFERENCES products (slug) ON DELETE CASCADE,
  size TEXT NOT NULL CHECK (size IN ('8in', '9in')),
  price_sen INTEGER NOT NULL CHECK (price_sen > 0),
  PRIMARY KEY (slug, size)
);
INSERT INTO product_prices_new (slug, size, price_sen)
SELECT slug, '9in', price_sen FROM product_prices WHERE size = '8in';
DROP TABLE product_prices;
ALTER TABLE product_prices_new RENAME TO product_prices;
