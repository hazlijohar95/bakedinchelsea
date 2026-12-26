-- What a new local database starts with, which the tests rely on: the menu, pop-up №1 and the first waitlist.

INSERT INTO products (slug, name, tagline, description, collection, images, inside, allergens, active, sort) VALUES
  ('triple-chocolate', 'Triple Chocolate', 'Dark chocolate, three ways.', 'Our darkest cake. Chocolate sponge and whipped chocolate mousse, with a ganache drip and chocolate shards on top.', 'chocolate', '["11_november17_studio", "11_november17"]', 'Dark chocolate sponge · chocolate mousse · chocolate ganache drip · chocolate shards', 'Egg, dairy, gluten, soy. Made in a kitchen that handles nuts.', 1, 10),
  ('black-forest', 'Black Forest', 'Chocolate, cherries and cream.', 'The classic, done properly. Chocolate sponge with cherry compote and vanilla cream, topped with chocolate mousse and fresh cherries.', 'chocolate', '["08_november17_studio", "08_november17", "01_december01"]', 'Chocolate sponge · cherry compote · vanilla cream · chocolate mousse · fresh cherries', 'Egg, dairy, gluten, soy. Made in a kitchen that handles nuts.', 1, 20),
  ('chocolate-berries', 'Chocolate & Berries', 'Rich chocolate, bright fruit.', 'Chocolate sponge and chocolate cream, piled with strawberries and blueberries.', 'chocolate', '["06_december01_studio", "06_december01"]', 'Chocolate sponge · chocolate cream · ganache drip · strawberries · blueberries', 'Egg, dairy, gluten, soy. Made in a kitchen that handles nuts.', 1, 30),
  ('chocolate-meringue', 'Chocolate Toasted Meringue', 'Chocolate under a torched cloud.', 'Chocolate sponge and mousse with a ganache drip, under torched Swiss meringue.', 'chocolate', '["07_november17_studio", "07_november17"]', 'Chocolate sponge · chocolate mousse · ganache drip · torched Swiss meringue', 'Egg, dairy, gluten, soy. Made in a kitchen that handles nuts.', 1, 40),
  ('red-velvet-rose', 'Red Velvet Rose', 'Red velvet, strawberries, rose.', 'Red velvet layers with whipped cream cheese cream and strawberries, finished with edible rose petals.', 'fruit', '["03_december01_studio", "03_december01"]', 'Red velvet sponge · cream cheese cream · strawberries · edible rose petals', 'Egg, dairy, gluten. Made in a kitchen that handles nuts.', 1, 50),
  ('mango-cream', 'Mango & Cream', 'Fresh mango, soft cream.', 'Vanilla butter sponge, Chantilly cream and a lot of fresh mango.', 'fruit', '["12_november17_studio", "12_november17"]', 'Vanilla sponge · Chantilly cream · fresh mango', 'Egg, dairy, gluten. Made in a kitchen that handles nuts.', 1, 60),
  ('pandan-berries', 'Pandan & Berries', 'Fragrant pandan, tart berries.', 'Pandan sponge layered with pandan cream, topped with raspberries, blackberries and a little chocolate.', 'fruit', '["10_november17_studio", "10_november17"]', 'Pandan sponge · pandan cream · raspberries · blackberries', 'Egg, dairy, gluten. Made in a kitchen that handles nuts.', 1, 70),
  ('caramel-walnut', 'Caramel Walnut', 'Brown sugar, salted caramel, crunch.', 'Brown sugar sponge with whipped cream and salted caramel, topped with candied walnuts.', 'caramel', '["04_december01_studio", "04_december01"]', 'Brown sugar sponge · whipped cream · salted caramel · candied walnuts', 'Egg, dairy, gluten, tree nuts (walnut).', 1, 80),
  ('caramel-popcorn', 'Salted Caramel Popcorn', 'Chocolate, caramel, popcorn.', 'Chocolate layers with salted caramel and chocolate mousse, topped with caramel popcorn and chocolate shards.', 'caramel', '["05_december01_studio", "05_december01"]', 'Chocolate sponge · salted caramel · chocolate mousse · caramel popcorn · chocolate shards', 'Egg, dairy, gluten, soy. Made in a kitchen that handles nuts.', 1, 90),
  ('vanilla-meringue', 'Vanilla Burnt Meringue', 'Vanilla, chocolate, torched meringue.', 'Vanilla butter sponge with chocolate mousse and a ganache drip, under torched meringue.', 'caramel', '["02_december01_studio", "02_december01"]', 'Vanilla sponge · chocolate mousse · ganache drip · torched Swiss meringue', 'Egg, dairy, gluten, soy. Made in a kitchen that handles nuts.', 1, 100);

INSERT INTO product_prices (slug, size, price_sen) VALUES
  ('triple-chocolate', '9in', 48000),
  ('black-forest', '9in', 48000),
  ('chocolate-berries', '9in', 48000),
  ('chocolate-meringue', '9in', 48000),
  ('red-velvet-rose', '9in', 48000),
  ('mango-cream', '9in', 48000),
  ('pandan-berries', '9in', 48000),
  ('caramel-walnut', '9in', 48000),
  ('caramel-popcorn', '9in', 48000),
  ('vanilla-meringue', '9in', 48000);

INSERT INTO popups (id, status, title, venue, area, maps_query, starts_at, ends_at, notes, partners, cover, price_sen, per_person_max, walkin_reserve, opens_at, cutoff_at, early_hours, window_minutes, window_capacity, published_at, cancelled_at, changed_at, revision, created_at, updated_at, save_token) VALUES
  ('popup-01', 'published', 'Pop-up №1', 'Paolo Paolo @ The Five', 'Damansara Heights, Kuala Lumpur', 'Paolo Paolo The Five Damansara Heights Kuala Lumpur', '2026-12-05T15:00:00+08:00', '2026-12-05T17:00:00+08:00', '[{"icon":"slice","text":"Slices only"},{"icon":"calendar","text":"No pre-orders"}]', '[{"icon":"coffee","label":"Coffee by","handle":"collective.my","url":"https://www.instagram.com/collective.my"},{"icon":"gelato","label":"Gelato by","handle":"paolopaologelato","url":"https://www.instagram.com/paolopaologelato"}]', '', 3000, 2, 0, NULL, NULL, 24, 0, 0, '2026-11-20T00:00:00+08:00', NULL, NULL, 0, '2026-11-20T00:00:00+08:00', '2026-11-20T00:00:00+08:00', NULL);

INSERT INTO waitlists (id, title, opens_at, closes_at, popup_id, flavours, created_at, updated_at) VALUES
  ('waitlist-01', 'Pop-up №2', '2026-12-25T00:00:00+08:00', '2027-01-07T23:59:00+08:00', NULL, '[]', '2026-12-19T00:00:00+08:00', '2026-12-19T00:00:00+08:00');
