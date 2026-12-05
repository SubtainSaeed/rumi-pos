// Factory data: the RUMI Café menu, settings and the first admin account.

// all Kinza flavours are one 0.300 item; burgers add with one tap (meal upgrade is optional, sauce choice removed)
export const OLD_KINZA_IDS = ['kinza-cola', 'kinza-cola-zero', 'kinza-lemon-zero', 'kinza-blackcurrant', 'kinza-citrus'];
export const KINZA_ITEM = { id: 'kinza', catId: 'drinks', name: 'Kinza (any flavour)', price: 300, desc: '', modGroups: [], soldOut: false };
export const MEAL_OPTIONS = [{ id: 'meal-0', name: 'Make it a meal (fries + Kinza)', price: 500 }];
// items the café sells on its old till (Pralix) that the first menu missed; added once to existing tills too
export const EXTRA_ITEMS = [
  ['zingeratha-wrap', 'wraps', 'Zingeratha Wrap', 1200, 'Wrap only (the Twister comes with fries & Kinza)'],
  ['sandos-sandwich', 'snacks', 'Sandos Sandwich', 599],
  ['dip-sauce', 'snacks', 'Dip Sauce', 100],
  ['rumi-tea', 'drinks', 'Rumi Signature Tea', 200],
  ['peach-ice-tea', 'drinks', 'Peach Ice Tea', 1500],
  ['hibiscus-berries', 'drinks', 'Hibiscus Mixed Berries', 1500],
  ['shake', 'drinks', 'Shake', 1000],
  ['fresh-juice', 'drinks', 'Fresh Juice', 800],
].map(([id, catId, name, price, desc = '']) => ({ id, catId, name, price, desc, modGroups: [], soldOut: false }));

export const DEFAULT_SETTINGS = {
  cafeName: 'RUMI Café',
  address: 'Mawaleh South Marina, Yaqoot Building, Seeb, Muscat',
  phone: '98183175',
  instagram: '@rumi_cafee',
  reviewUrl: 'https://g.page/r/CWEmlcZ0n43vEAE/review',
  receiptFooter: 'Thank you for visiting RUMI Café!\nPlease scan to leave us a Google review.',
  vatEnabled: false,
  vatRate: 5,
  vatInclusive: true,
  vatNumber: '',
  // Sunday..Saturday [open, close]; a close at or before the open time means after midnight
  hours: [['12:00', '00:00'], ['12:00', '00:00'], ['12:00', '00:00'], ['12:00', '00:00'], ['12:00', '00:00'], ['16:00', '01:00'], ['12:00', '00:00']],
  bankOpening: 0, bankFrom: '', // calculated bank balance starts from this amount on this day
};

export function defaultMenu() {
  const item = (id, catId, name, price, desc = '', modGroups = []) =>
    ({ id, catId, name, price, desc, modGroups, soldOut: false });
  const burger = ['meal'];
  const CAT_ORDER = ['beef', 'chicken', 'wraps', 'meals', 'snacks', 'drinks'];
  return {
    categories: [
      { id: 'beef', name: 'Beef Smash', icon: '🍔' },
      { id: 'chicken', name: 'Chicken Burger', icon: '🍗' },
      { id: 'wraps', name: 'Wraps', icon: '🌯' },
      { id: 'meals', name: 'Meals', icon: '🍱' },
      { id: 'snacks', name: 'Snacks & Bites', icon: '🍟' },
      { id: 'drinks', name: 'Drinks', icon: '🥤' },
    ],
    modGroups: [
      { id: 'meal', name: 'Make it a meal', hint: 'Adds fries + a Kinza', min: 0, max: 1, options: MEAL_OPTIONS.map(o => ({ ...o })) },
    ],
    items: [
      item('rumi-classic', 'beef', 'Rumi Classic', 1800, '', burger),
      item('bull-mushroom', 'beef', 'Bull Mushroom', 2200, '', burger),
      item('last-dance', 'beef', 'Last Dance', 2600, '', burger),
      item('grilled-chicken-pro', 'chicken', 'Grilled Chicken Pro', 1600, '', burger),
      item('smoked-mushroom', 'chicken', 'Smoked Mushroom', 1800, '', burger),
      item('crispy-zinger', 'chicken', 'Crispy Zinger', 1400, '', burger),
      item('zingeratha-twister', 'wraps', 'Zingeratha Twister', 1500, 'Comes with fries & Kinza'),
      item('signature-solo', 'meals', 'Signature Solo', 3500, 'Serves 1: beef loaded fries, cheese chilli balls (6 pcs), Kinza Citrus'),
      item('alfredo-pasta-meal', 'meals', 'Alfredo Pasta Meal', 4300, 'Serves 2: Alfredo pasta, loaded fries, Kinza Cola Lemon'),
      item('family-feast', 'meals', 'Family Feast', 8200, 'Serves 4: Alfredo pasta, beef loaded fries, chicken dynamite fries, cheese chilli balls (6 pcs), 4 Kinza'),
      item('alfredo-pasta', 'snacks', 'Alfredo Pasta', 2200),
      item('chicken-dynamite-fries', 'snacks', 'Chicken Dynamite Fries', 1800),
      item('signature-beef-frites', 'snacks', 'Signature Beef Frites', 2000),
      item('cheese-chilli-balls', 'snacks', 'Cheese Chilli Balls (6 pcs)', 1500),
      item('plain-fries', 'snacks', 'Plain Fries with Sauce', 800),
      item('starter-box', 'snacks', 'Starter Box', 2000),
      item('water', 'drinks', 'Water', 100),
      { ...KINZA_ITEM },
    ].concat(EXTRA_ITEMS.map(i => ({ ...i })))
      .sort((a, b) => CAT_ORDER.indexOf(a.catId) - CAT_ORDER.indexOf(b.catId)),
  };
}

// PIN 1234 is hashed on first run; mustChange forces a new PIN at first login.
export const DEFAULT_ADMIN = { id: 'admin', name: 'Admin', role: 'admin', pin: '1234', mustChange: true };

// Purchase heads — same ids as supabase/migrations/0003_seed.sql. Defaults can be renamed or hidden, not deleted.
export const DEFAULT_HEADS = [
  ['meat', 'Meat & Chicken', 'لحوم ودواجن'], ['vegetables', 'Vegetables & Fruit', 'خضروات وفواكه'], ['bread', 'Bread & Bakery', 'خبز ومخبوزات'],
  ['dairy', 'Dairy & Cheese', 'ألبان وأجبان'], ['sauces', 'Sauces & Dry Goods', 'صلصات ومواد جافة'], ['drinks', 'Drinks', 'مشروبات'],
  ['packaging', 'Packaging', 'تغليف'], ['gas', 'Gas & Fuel', 'غاز ووقود'], ['utilities', 'Electricity & Water', 'كهرباء وماء'],
  ['rent', 'Rent', 'إيجار'], ['salaries', 'Salaries', 'رواتب'], ['maintenance', 'Maintenance', 'صيانة'], ['marketing', 'Marketing', 'تسويق'],
  ['other', 'Other', 'أخرى'],
].map(([id, name, nameAr], i) => ({ id, name, nameAr, isDefault: true, active: true, sort: id === 'other' ? 99 : i + 1 }));

export const PAY_METHODS = { cash_drawer: 'Cash from till drawer', cash_other: 'Cash (not from till)', bank: 'Bank transfer', card: 'Card' };
