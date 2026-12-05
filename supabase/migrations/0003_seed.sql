-- Default purchase heads (editable; custom heads are added from the POS).
insert into public.purchase_heads(id, name_en, name_ar, is_default, sort) values
  ('meat',        'Meat & Chicken',      'لحوم ودواجن',        true, 1),
  ('vegetables',  'Vegetables & Fruit',  'خضروات وفواكه',      true, 2),
  ('bread',       'Bread & Bakery',      'خبز ومخبوزات',       true, 3),
  ('dairy',       'Dairy & Cheese',      'ألبان وأجبان',        true, 4),
  ('sauces',      'Sauces & Dry Goods',  'صلصات ومواد جافة',    true, 5),
  ('drinks',      'Drinks',              'مشروبات',             true, 6),
  ('packaging',   'Packaging',           'تغليف',               true, 7),
  ('gas',         'Gas & Fuel',          'غاز ووقود',           true, 8),
  ('utilities',   'Electricity & Water', 'كهرباء وماء',         true, 9),
  ('rent',        'Rent',                'إيجار',               true, 10),
  ('salaries',    'Salaries',            'رواتب',               true, 11),
  ('maintenance', 'Maintenance',         'صيانة',               true, 12),
  ('marketing',   'Marketing',           'تسويق',               true, 13),
  ('other',       'Other',               'أخرى',                true, 99)
on conflict (id) do nothing;
