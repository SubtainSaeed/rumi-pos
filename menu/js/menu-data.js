/* ==========================================================================
   RUMI — MENU DATA (reused from the RUMI menu artifact; ids now match the POS)
   Prices are in BAISA (1 OMR = 1000). When the cloud is connected, live prices
   and sold-out flags come from the POS menu and override these values; the server
   always re-prices orders, so these numbers are for display only.
   ========================================================================== */

const RUMI_CONFIG = {
  currency: "OMR",
  tagline: { en: "Burgers, Pasta & more", ar: "برجر، باستا والمزيد" },
  phone: "98183175",
  instagram: "https://www.instagram.com/rumi_cafee",
  maps: "https://maps.app.goo.gl/or8hHa5wkgUBgxMdA",
  address: { en: "Mawaleh South Marina, Yaqoot Building, Seeb, Muscat", ar: "الموالح الجنوبية، مارينا، بناية ياقوت، السيب، مسقط" },
  heroImage: "assets/images/hero-feature.webp",
  notes: {
    en: ["Sauce on request: Rumi Signature (mild), Spicy Chipotle, Cheese, Mushroom — add it in the note.", "Make any burger a meal for +OMR 0.500 (drink + fries)."],
    ar: ["الصوص حسب الطلب: رومي الخاص (خفيف)، تشيبوتلي حار، جبن، مشروم — اكتبه في الملاحظة.", "حوّل أي برجر إلى وجبة بـ ٠٫٥٠٠ ر.ع إضافية (مشروب + بطاطس)."]
  }
};

const RUMI_CATEGORIES = [
  { id: "all", name: "All Items", nameAr: "الكل", icon: "🍽️" },
  { id: "beef", name: "Beef Smash", nameAr: "سماش لحم", icon: "🍔" },
  { id: "chicken", name: "Chicken Burger", nameAr: "برجر دجاج", icon: "🍗" },
  { id: "wraps", name: "Wraps", nameAr: "راب", icon: "🌯" },
  { id: "meals", name: "Meals", nameAr: "وجبات", icon: "🍱" },
  { id: "snacks", name: "Snacks & Bites", nameAr: "سناكات ومقبلات", icon: "🍟" },
  { id: "drinks", name: "Drinks", nameAr: "مشروبات", icon: "🥤" }
];

const KINZA = [["Kinza Cola", "كينزا كولا"], ["Kinza Cola Zero", "كينزا كولا زيرو"], ["Kinza Lemon Zero", "كينزا ليمون زيرو"],
  ["Kinza Blackcurrant", "كينزا توت أسود"], ["Kinza Citrus", "كينزا حمضيات"]];

/* Option ids match the POS (js/defaults.js) so the server can price them. */
const RUMI_MODS = [
  { id: "meal", name: "Make it a meal", nameAr: "اجعلها وجبة", hint: "Adds fries + a Kinza", hintAr: "تضيف بطاطس وكينزا", min: 0, max: 1,
    options: [{ id: "meal-0", name: "Make it a meal (fries + Kinza)", nameAr: "اجعلها وجبة (بطاطس + كينزا)", price: 500 }] },
  { id: "sauce", name: "Choose your sauce", nameAr: "اختر الصوص", min: 1, max: 1,
    options: [
      { id: "sauce-sig", name: "Rumi Signature (mild)", nameAr: "صوص رومي الخاص (خفيف)", price: 0 },
      { id: "sauce-chip", name: "Spicy Chipotle", nameAr: "تشيبوتلي حار", price: 0 },
      { id: "sauce-cheese", name: "Cheese", nameAr: "جبن", price: 0 },
      { id: "sauce-mush", name: "Mushroom", nameAr: "مشروم", price: 0 }] }
];

var B = ["meal"], EMB = "assets/images/emblem.webp", DRINK = "assets/images/drink.webp";
var RUMI_ITEMS = [
  { id: "rumi-classic", category: "beef", name: "Rumi Classic", nameAr: "رومي كلاسيك", price: 1800, modGroups: B,
    desc: "Single Angus smashed beef patty with crispy edges and melted cheddar, topped with house signature sauce on a toasted royal bun.",
    descAr: "قطعة لحم أنجوس سماش بحواف مقرمشة وجبن شيدر ذائب مع صوص رومي الخاص في خبز محمّص.",
    img: "assets/images/rumi-classic-photo.webp", cover: true, popular: true },
  { id: "bull-mushroom", category: "beef", name: "Bull Mushroom", nameAr: "بول مشروم", price: 2200, modGroups: B, badge: "Best Seller", badgeAr: "الأكثر مبيعاً",
    desc: "Double smashed Angus beef layered with caramelized onions, melted cheese and velvety mushroom sauce.",
    descAr: "قطعتا لحم أنجوس سماش مع بصل مكرمل وجبن ذائب وصوص مشروم كريمي.",
    img: "assets/images/bull-mushroom-photo.webp", cover: true, popular: true },
  { id: "last-dance", category: "beef", name: "Last Dance", nameAr: "لاست دانس", price: 2600, modGroups: B, badge: "Viral", badgeAr: "ترند",
    desc: "Triple patties of pure Angus beef with caramelized onions, melted cheese and fresh toppings on a toasted bun.",
    descAr: "ثلاث قطع لحم أنجوس مع بصل مكرمل وجبن ذائب وإضافات طازجة في خبز محمّص.",
    img: "assets/images/last-dance-photo.webp", cover: true, popular: true },
  { id: "grilled-chicken-pro", category: "chicken", name: "Grilled Chicken Pro", nameAr: "دجاج مشوي برو", price: 1600, modGroups: B,
    desc: "Grilled chicken breast on a toasted bun with caramelized onions and our signature sauce.",
    descAr: "صدر دجاج مشوي في خبز محمّص مع بصل مكرمل وصوص رومي الخاص.", img: EMB },
  { id: "smoked-mushroom", category: "chicken", name: "Smoked Mushroom", nameAr: "سموكد مشروم", price: 1800, modGroups: B,
    desc: "Tender chicken burger topped with silky smoked mushrooms and in-house sauce.",
    descAr: "برجر دجاج طري مع مشروم مدخّن وصوص البيت.", img: EMB },
  { id: "crispy-zinger", category: "chicken", name: "Crispy Zinger", nameAr: "كرسبي زنجر", price: 1400, modGroups: B, badge: "Best Seller", badgeAr: "الأكثر مبيعاً",
    desc: "Crispy chicken patty with fresh lettuce and melted cheese, topped with our signature sauce.",
    descAr: "دجاج مقرمش مع خس طازج وجبن ذائب وصوص رومي الخاص.", img: EMB, popular: true },
  { id: "zingeratha-twister", category: "wraps", name: "Zingeratha Twister", nameAr: "زنجراثا تويستر", price: 1500, badge: "Viral", badgeAr: "ترند",
    desc: "Crispy chicken wrapped in soft flatbread with lettuce and creamy sauce. Served with fries and a drink.",
    descAr: "دجاج مقرمش ملفوف بخبز طري مع خس وصوص كريمي. يقدم مع بطاطس ومشروب.", img: EMB, popular: true },
  { id: "signature-solo", category: "meals", name: "Signature Solo (for one)", nameAr: "وجبة رومي الفردية", price: 3500,
    desc: "Beef loaded fries, Cheese Chilli Balls (6 pcs) and a Kinza Citrus.",
    descAr: "بطاطس محمّلة باللحم، كرات جبن وفلفل (٦ قطع) وكينزا حمضيات.", img: "assets/images/beef-dynamite.webp" },
  { id: "alfredo-pasta-meal", category: "meals", name: "Alfredo Pasta Meal (for two)", nameAr: "وجبة باستا ألفريدو (لشخصين)", price: 4300,
    desc: "Creamy Alfredo Pasta with loaded fries and a Kinza Cola Lemon — a meal for two.",
    descAr: "باستا ألفريدو كريمية مع بطاطس محمّلة وكينزا كولا ليمون — وجبة لشخصين.", img: "assets/images/alfredo-pasta.webp" },
  { id: "family-feast", category: "meals", name: "Family Feast (for four)", nameAr: "وليمة العائلة (لأربعة)", price: 8200, badge: "Best Value", badgeAr: "أفضل قيمة",
    desc: "Alfredo Pasta, beef loaded fries, chicken dynamite fries, Cheese Chilli Balls (6 pcs) and four Kinza drinks.",
    descAr: "باستا ألفريدو، بطاطس باللحم، بطاطس دجاج ديناميت، كرات جبن وفلفل (٦ قطع) وأربعة مشروبات كينزا.", img: EMB, popular: true },
  { id: "alfredo-pasta", category: "snacks", name: "Alfredo Pasta", nameAr: "باستا ألفريدو", price: 2200,
    desc: "Creamy garlic-parmesan sauce with a layer of grilled chicken.",
    descAr: "صوص الثوم والبارميزان الكريمي مع دجاج مشوي.", img: "assets/images/alfredo-pasta.webp" },
  { id: "chicken-dynamite-fries", category: "snacks", name: "Chicken Dynamite Fries", nameAr: "بطاطس دجاج ديناميت", price: 1800,
    desc: "Crispy fries topped with crispy chicken bites and Rumi's signature sauces.",
    descAr: "بطاطس مقرمشة مع قطع دجاج مقرمشة وصوصات رومي.", img: "assets/images/dynamite-chicken.webp", popular: true },
  { id: "signature-beef-frites", category: "snacks", name: "Signature Beef Frites", nameAr: "بطاطس رومي باللحم", price: 2000,
    desc: "Crinkle fries loaded with seasoned beef, savory sauces, jalapeños and melted cheese.",
    descAr: "بطاطس مموجة محمّلة بلحم متبّل وصوصات وهالابينو وجبن ذائب.", img: "assets/images/beef-dynamite.webp" },
  { id: "cheese-chilli-balls", category: "snacks", name: "Cheese Chilli Balls (6 pcs)", nameAr: "كرات الجبن والفلفل (٦ قطع)", price: 1500, badge: "Too Much Hype", badgeAr: "مطلوب جداً",
    desc: "Crispy golden cheese-chilli balls with a creamy dip.", descAr: "كرات جبن وفلفل ذهبية مقرمشة مع صوص كريمي.",
    img: "assets/images/jalapeno-balls.webp", popular: true },
  { id: "plain-fries", category: "snacks", name: "Plain Fries with Sauce", nameAr: "بطاطس مع صوص", price: 800,
    desc: "Golden crinkle fries served with sauce.", descAr: "بطاطس مموجة ذهبية مع صوص.", img: "assets/images/regular-fries.webp" },
  { id: "starter-box", category: "snacks", name: "Starter Box", nameAr: "صندوق المقبلات", price: 2000,
    desc: "Crinkle fries, 3 cheese-ball bites and chicken strips with extra-spicy dip.",
    descAr: "بطاطس مموجة، ٣ كرات جبن وستربس دجاج مع صوص حار جداً.", img: EMB },
  { id: "water", category: "drinks", name: "Water", nameAr: "ماء", price: 100, desc: "Chilled still water.", descAr: "ماء بارد.", img: DRINK }
].concat([{ id: "kinza", category: "drinks", name: "Kinza (any flavour)", nameAr: "كينزا (أي نكهة)", price: 300,
  desc: "Can. Flavours: " + KINZA.map(function (k) { return k[0].replace("Kinza ", ""); }).join(", ") + " — add yours in the note.",
  descAr: "علبة. النكهات: " + KINZA.map(function (k) { return k[1].replace("كينزا ", ""); }).join("، ") + " — اكتب نكهتك في الملاحظة.", img: DRINK }]);
