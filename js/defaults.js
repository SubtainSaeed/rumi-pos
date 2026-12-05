// Factory data: the RUMI Café menu, settings and the first admin account.

const KINZA = ['Kinza Cola', 'Kinza Cola Zero', 'Kinza Lemon Zero', 'Kinza Blackcurrant', 'Kinza Citrus'];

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
};

export function defaultMenu() {
  const item = (id, catId, name, price, desc = '', modGroups = []) =>
    ({ id, catId, name, price, desc, modGroups, soldOut: false });
  const burger = ['meal', 'sauce'];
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
      {
        id: 'meal', name: 'Make it a meal', hint: 'Adds fries + a drink — pick the drink', min: 0, max: 1,
        options: KINZA.map((k, i) => ({ id: 'meal-' + i, name: 'Meal with ' + k, price: 500 })),
      },
      {
        id: 'sauce', name: 'Choose your sauce', hint: '', min: 1, max: 1,
        options: [
          { id: 'sauce-sig', name: 'Rumi Signature (mild)', price: 0 },
          { id: 'sauce-chip', name: 'Spicy Chipotle', price: 0 },
          { id: 'sauce-cheese', name: 'Cheese', price: 0 },
          { id: 'sauce-mush', name: 'Mushroom', price: 0 },
        ],
      },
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
      ...KINZA.map(k => item(k.toLowerCase().replace(/ /g, '-'), 'drinks', k, 300)),
    ],
  };
}

// PIN 1234 is hashed on first run; mustChange forces a new PIN at first login.
export const DEFAULT_ADMIN = { id: 'admin', name: 'Admin', role: 'admin', pin: '1234', mustChange: true };
