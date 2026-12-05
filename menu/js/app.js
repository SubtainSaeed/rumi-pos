/* ==========================================================================
   RUMI CAFÉ — QR MENU (reused from the RUMI menu artifact)
   Arabic by default, English toggle, cart with sauces/meal options, online order
   to the café (Supabase rpc place_online_order) with live status.
   Money is integer BAISA. The server re-prices every order; client prices are display only.
   ========================================================================== */
(function () {
  "use strict";

  var T = {
    ar: { tagline: RUMI_CONFIG.tagline.ar, heroTitle: "اطلب من<br><span>سيارتك</span>", heroSub: "برجر أنجوس سماش، بطاطس محمّلة وراب طازج — يُحضّر عند الطلب.",
      explore: "تصفح القائمة", search: "ابحث في القائمة…", popular: "الأكثر طلباً", fullMenu: "القائمة الكاملة", results: "نتائج البحث",
      noResults: "لا توجد أصناف مطابقة.", footerTag: "طازج دائماً، يُقدَّم بروح.", findUs: "موقعنا", navHome: "الرئيسية", navSearch: "بحث", navMenu: "القائمة",
      navCart: "السلة", yourOrder: "طلبك", empty: "سلتك فارغة.", emptySub: "أضف شيئاً لذيذاً من القائمة.", firstName: "الاسم الأول", lastName: "اسم العائلة",
      phone: "رقم الهاتف (٨ أرقام)", carPlate: "رقم السيارة", notes: "ملاحظات خاصة (اختياري)",
      consent: "أوافق على أن يستخدم مقهى رومي اسمي ورقم هاتفي ورقم سيارتي فقط لتحضير هذا الطلب وتسليمه، وتُحذف بعد ٩٠ يوماً.",
      total: "الإجمالي", place: "أرسل الطلب", clear: "إفراغ السلة", add: "أضف إلى السلة", added: "تمت الإضافة", each: "للواحدة", remove: "حذف",
      offline: "الطلب أونلاين غير متاح الآن. يرجى الطلب من الكاشير أو الاتصال بنا.", orderNo: "رقم الطلب", done: "تم",
      choose: "يرجى اختيار: ", soldOut: "نفدت الكمية", required: "مطلوب", optional: "اختياري",
      errName: "يرجى كتابة الاسم الأول واسم العائلة.", errPhone: "رقم هاتف عماني غير صحيح (٨ أرقام يبدأ بـ 7 أو 9 أو 2).",
      errPlate: "يرجى كتابة رقم السيارة.", errConsent: "يرجى الموافقة على استخدام البيانات لإتمام الطلب.", errSend: "تعذر إرسال الطلب. حاول مرة أخرى أو اطلب من الكاشير.",
      errBusy: "طلبات كثيرة الآن، يرجى الانتظار قليلاً.", sending: "جارٍ الإرسال…",
      stPending: "تم استلام طلبك", stPendingText: "بانتظار تأكيد الكاشير. ابقَ في سيارتك وسنحضره إليك.",
      stAccepted: "تم قبول طلبك", stAcceptedText: "المطبخ يحضّر طلبك الآن. سنحضره إلى سيارتك.",
      stRejected: "لم يتم قبول الطلب", stRejectedText: "نعتذر، لم نتمكن من قبول طلبك. يرجى التواصل مع الكاشير." },
    en: { tagline: RUMI_CONFIG.tagline.en, heroTitle: "Order from<br><span>your car</span>", heroSub: "Angus smash burgers, loaded fries and fresh wraps — crafted to order.",
      explore: "Explore Menu", search: "Search the menu…", popular: "Popular Picks", fullMenu: "Full Menu", results: "Search Results",
      noResults: "No items match your search.", footerTag: "Made fresh, served with soul.", findUs: "Find Us", navHome: "Home", navSearch: "Search", navMenu: "Menu",
      navCart: "Cart", yourOrder: "Your Order", empty: "Your cart is empty.", emptySub: "Add something delicious from the menu.", firstName: "First name",
      lastName: "Last name", phone: "Phone (8 digits)", carPlate: "Car plate", notes: "Special instructions (optional)",
      consent: "I agree that RUMI Café uses my name, phone and car plate only to prepare and hand over this order. They are deleted after 90 days.",
      total: "Total", place: "Place order", clear: "Clear cart", add: "Add to cart", added: "Added", each: "each", remove: "Remove",
      offline: "Online ordering is not available right now. Please order at the counter or call us.", orderNo: "Order no.", done: "Done",
      choose: "Please choose: ", soldOut: "Sold out", required: "required", optional: "optional",
      errName: "Please enter your first and last name.", errPhone: "Enter a valid Oman mobile number (8 digits, starting 7, 9 or 2).",
      errPlate: "Please enter your car plate.", errConsent: "Please agree to the data use so we can take your order.", errSend: "Could not send the order. Please try again or order at the counter.",
      errBusy: "We are very busy right now, please wait a moment.", sending: "Sending…",
      stPending: "Order received", stPendingText: "Waiting for the cashier to confirm. Stay in your car — we will bring it to you.",
      stAccepted: "Order accepted", stAcceptedText: "The kitchen is preparing your order. We will bring it to your car.",
      stRejected: "Order not accepted", stRejectedText: "Sorry, we could not accept your order. Please speak to the cashier." }
  };
  var lang = localStorage.getItem("rumi_lang") === "en" ? "en" : "ar";
  var t = function (k) { return T[lang][k]; };
  var L = function (o, f) { return (lang === "ar" && o[f + "Ar"]) || o[f] || ""; };

  /* ---------- money ---------- */
  function fmt(b) {
    var s = (lang === "ar" ? "ر.ع " : "OMR ") + Math.floor(b / 1000) + "." + String(b % 1000).padStart(3, "0");
    return s;
  }

  /* ---------- cloud ---------- */
  var CLOUD = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(RUMI_CLOUD.url || "") && RUMI_CLOUD.anonKey ? RUMI_CLOUD : null;
  function api(path, body) {
    return fetch(CLOUD.url + "/rest/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: { apikey: CLOUD.anonKey, Authorization: "Bearer " + CLOUD.anonKey, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (!r.ok) { var e = new Error((j && j.message) || "HTTP " + r.status); throw e; }
        return j;
      });
    });
  }
  // live prices / sold-out / availability from the POS menu
  function loadLiveMenu() {
    if (!CLOUD) return Promise.resolve();
    return Promise.all([api("public_menu?select=*"), api("public_modifiers?select=*")]).then(function (r) {
      var live = {}; r[0].forEach(function (m) { live[m.id] = m; });
      RUMI_ITEMS = RUMI_ITEMS.filter(function (it) { return live[it.id]; }).map(function (it) {
        var m = live[it.id];
        return Object.assign({}, it, { price: m.price, soldOut: m.sold_out, modGroups: m.mod_groups || [], nameAr: m.name_ar || it.nameAr, name: m.name_en || it.name });
      });
      r[1].forEach(function (g) {
        var mine = RUMI_MODS.filter(function (x) { return x.id === g.id; })[0];
        if (!mine) return;
        mine.min = g.min; mine.max = g.max;
        mine.options = g.options.map(function (o) {
          var old = mine.options.filter(function (x) { return x.id === o.id; })[0] || {};
          return { id: o.id, name: o.name, nameAr: o.nameAr || old.nameAr, price: o.price };
        });
      });
    }).catch(function () { /* keep the bundled menu */ });
  }

  /* ---------- state ---------- */
  var STORE_KEY = "rumi_cart_v2";
  var cart = []; // [{ key, id, mods:[optionId], qty }]
  var activeCat = "all", query = "";
  function itemById(id) { return RUMI_ITEMS.filter(function (i) { return i.id === id; })[0]; }
  function groupsOf(it) { return (it.modGroups || []).map(function (g) { return RUMI_MODS.filter(function (m) { return m.id === g; })[0]; }).filter(Boolean); }
  function optById(oid) {
    for (var i = 0; i < RUMI_MODS.length; i++) { var o = RUMI_MODS[i].options.filter(function (x) { return x.id === oid; })[0]; if (o) return o; }
  }
  function unit(line) { var it = itemById(line.id); return it.price + line.mods.reduce(function (s, m) { var o = optById(m); return s + (o ? o.price : 0); }, 0); }
  function loadCart() {
    try {
      cart = (JSON.parse(localStorage.getItem(STORE_KEY)) || []).filter(function (l) { var it = itemById(l.id); return it && !it.soldOut && l.qty > 0; });
    } catch (e) { cart = []; }
  }
  function saveCart() { try { localStorage.setItem(STORE_KEY, JSON.stringify(cart)); } catch (e) {} }
  function cartCount() { return cart.reduce(function (n, l) { return n + l.qty; }, 0); }
  function cartTotal() { return cart.reduce(function (s, l) { return s + unit(l) * l.qty; }, 0); }

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var el = function (tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* ---------- language ---------- */
  function applyLang() {
    document.documentElement.lang = lang; document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.querySelectorAll("[data-i18n]").forEach(function (e) { e.textContent = t(e.dataset.i18n); });
    document.querySelectorAll("[data-i18n-html]").forEach(function (e) { e.innerHTML = t(e.dataset.i18nHtml); });
    document.querySelectorAll("[data-i18n-ph]").forEach(function (e) { e.placeholder = t(e.dataset.i18nPh); });
    $("#langBtn").textContent = lang === "ar" ? "English" : "العربية";
    var ad = $("#footerAddress"); if (ad) ad.textContent = RUMI_CONFIG.address[lang];
    renderCats(); renderNotes(); renderPopular(); renderMenu(); syncCartUI();
  }

  /* ---------- render ---------- */
  function renderCats() {
    var wrap = $("#catScroll"); wrap.innerHTML = "";
    RUMI_CATEGORIES.forEach(function (c) {
      var b = el("button", "cat-chip" + (c.id === activeCat ? " active" : ""));
      b.innerHTML = '<span class="ci">' + c.icon + '</span><span class="cn">' + esc(L(c, "name")) + "</span>";
      b.addEventListener("click", function () { activeCat = c.id; renderCats(); renderMenu(); $("#menuHeading").scrollIntoView({ behavior: "smooth", block: "start" }); });
      wrap.appendChild(b);
    });
  }
  function renderNotes() {
    var box = $("#notesStrip"), notes = RUMI_CONFIG.notes[lang] || [];
    box.hidden = !notes.length;
    box.innerHTML = notes.map(function (n) { return '<span class="note-item"><i>✦</i>' + esc(n) + "</span>"; }).join("");
  }
  function imgTag(it) { return '<img loading="lazy" class="' + (it.cover ? "cover" : "") + '" src="' + esc(it.img || EMB) + '" alt="' + esc(L(it, "name")) + '">'; }
  function thumbCls(base, it) { return base + (it.cover ? " photo" : ""); }
  function badgeTag(it) {
    if (it.soldOut) return '<span class="badge sold">' + esc(t("soldOut")) + "</span>";
    return it.badge ? '<span class="badge">' + esc(L(it, "badge")) + "</span>" : "";
  }
  function addBtn(it) { return '<button class="add-btn" ' + (it.soldOut ? "disabled " : "") + 'aria-label="' + esc(t("add") + " " + L(it, "name")) + '">+</button>'; }
  function wireCard(c, it, thumbSel, nameSel) {
    c.querySelector(thumbSel).addEventListener("click", function () { openModal(it.id); });
    c.querySelector(nameSel).addEventListener("click", function () { openModal(it.id); });
    c.querySelector(".add-btn").addEventListener("click", function (e) { quickAdd(it); bump(e.currentTarget); });
  }
  function renderPopular() {
    var rail = $("#popRail"); rail.innerHTML = "";
    var picks = RUMI_ITEMS.filter(function (i) { return i.popular; });
    $("#popularSection").hidden = !picks.length;
    picks.forEach(function (it) {
      var c = el("article", "pop-card" + (it.soldOut ? " sold-out" : ""));
      c.innerHTML = '<div class="' + thumbCls("pop-thumb", it) + '">' + badgeTag(it) + imgTag(it) + "</div>" +
        '<div class="pop-body"><h4>' + esc(L(it, "name")) + '</h4><div class="pop-foot"><span class="pop-price">' + fmt(it.price) + "</span>" + addBtn(it) + "</div></div>";
      wireCard(c, it, ".pop-thumb", "h4"); rail.appendChild(c);
    });
  }
  function renderMenu() {
    var grid = $("#menuGrid"); grid.innerHTML = "";
    var q = query.trim().toLowerCase();
    var list = RUMI_ITEMS.filter(function (it) {
      var hay = (it.name + " " + (it.nameAr || "") + " " + (it.desc || "") + " " + (it.descAr || "")).toLowerCase();
      return (activeCat === "all" || it.category === activeCat) && (!q || hay.indexOf(q) > -1);
    });
    var cat = RUMI_CATEGORIES.filter(function (c) { return c.id === activeCat; })[0];
    $("#menuHeading").textContent = q ? t("results") : (activeCat === "all" ? t("fullMenu") : L(cat, "name"));
    $("#noResults").hidden = list.length !== 0;
    list.forEach(function (it, idx) {
      var card = el("article", "card" + (it.soldOut ? " sold-out" : ""));
      card.style.transitionDelay = Math.min(idx * 45, 400) + "ms";
      card.innerHTML = '<div class="' + thumbCls("card-thumb", it) + '">' + badgeTag(it) + imgTag(it) + "</div>" +
        '<div class="card-body"><h3 class="card-name">' + esc(L(it, "name")) + '</h3><p class="card-desc">' + esc(L(it, "desc")) + "</p>" +
        '<div class="card-foot"><span class="price">' + fmt(it.price) + "</span>" + addBtn(it) + "</div></div>";
      wireCard(card, it, ".card-thumb", ".card-name"); grid.appendChild(card);
      requestAnimationFrame(function () { requestAnimationFrame(function () { card.classList.add("in"); }); });
    });
  }
  var EMB = "assets/images/emblem.webp";
  document.addEventListener("error", function (e) {
    var x = e.target; if (x && x.tagName === "IMG" && !x.dataset.fb) { x.dataset.fb = "1"; x.classList.remove("cover"); x.src = EMB; }
  }, true);
  function bump(btn) { btn.classList.remove("pop"); void btn.offsetWidth; btn.classList.add("pop"); }

  /* ---------- cart ---------- */
  function quickAdd(it) {
    if (it.soldOut) return;
    if (groupsOf(it).some(function (g) { return g.min > 0 || g.options.length; })) { openModal(it.id); return; }
    addLine(it.id, []);
  }
  function addLine(id, mods, silent) {
    var key = id + "|" + mods.slice().sort().join(",");
    var l = cart.filter(function (x) { return x.key === key; })[0];
    if (l) l.qty = Math.min(20, l.qty + 1); else cart.push({ key: key, id: id, mods: mods, qty: 1 });
    saveCart(); syncCartUI();
    if (!silent) toast(t("added") + " <b>" + esc(L(itemById(id), "name")) + "</b>");
  }
  function syncCartUI() {
    var count = cartCount();
    ["#cartCount", "#fabCount", "#bnCartCount"].forEach(function (s) { var e = $(s); if (e) { e.textContent = count; e.classList.toggle("show", count > 0); } });
    $("#fabCart").classList.toggle("show", count > 0);
    var body = $("#cartBody"); body.innerHTML = "";
    cart.forEach(function (l) {
      var it = itemById(l.id); if (!it) return;
      var u = unit(l);
      var mods = l.mods.map(function (m) { var o = optById(m); return o ? L(o, "name") : ""; }).filter(Boolean).join("، ");
      var line = el("div", "cart-line");
      line.innerHTML = '<div class="cl-thumb"><img src="' + esc(it.img || EMB) + '" alt=""></div>' +
        '<div class="cl-main"><p class="cl-name">' + esc(L(it, "name")) + "</p>" + (mods ? '<span class="cl-mods">' + esc(mods) + "</span>" : "") +
        '<span class="cl-price">' + fmt(u) + " " + t("each") + '</span><div class="cl-sub">' + fmt(u * l.qty) + "</div></div>" +
        '<div class="cl-side"><div class="qty"><button class="q-dec" aria-label="-">&minus;</button><span>' + l.qty + '</span><button class="q-inc" aria-label="+">+</button></div>' +
        '<button class="cl-remove">' + t("remove") + "</button></div>";
      line.querySelector(".q-dec").onclick = function () { l.qty--; if (l.qty <= 0) cart.splice(cart.indexOf(l), 1); saveCart(); syncCartUI(); };
      line.querySelector(".q-inc").onclick = function () { l.qty = Math.min(20, l.qty + 1); saveCart(); syncCartUI(); };
      line.querySelector(".cl-remove").onclick = function () { cart.splice(cart.indexOf(l), 1); saveCart(); syncCartUI(); };
      body.appendChild(line);
    });
    $("#cartTotal").textContent = fmt(cartTotal());
    $("#cartEmpty").style.display = count ? "none" : "";
    $("#cartFoot").hidden = !count;
    $("#placeBtn").disabled = !CLOUD; $("#offNote").hidden = !!CLOUD;
  }

  /* ---------- drawer & modal ---------- */
  function openDrawer() {
    $("#drawerScrim").hidden = false;
    requestAnimationFrame(function () { $("#drawerScrim").classList.add("show"); $("#cartDrawer").classList.add("open"); });
    $("#cartDrawer").setAttribute("aria-hidden", "false"); document.body.style.overflow = "hidden";
  }
  function closeDrawer() {
    $("#drawerScrim").classList.remove("show"); $("#cartDrawer").classList.remove("open");
    $("#cartDrawer").setAttribute("aria-hidden", "true"); document.body.style.overflow = "";
    setTimeout(function () { $("#drawerScrim").hidden = true; }, 350);
  }
  var modalId = null;
  function openModal(id) {
    var it = itemById(id); if (!it) return;
    modalId = id;
    var mi = $("#modalImg"); mi.classList.toggle("cover", !!it.cover); mi.dataset.fb = ""; mi.src = it.img || EMB; mi.alt = L(it, "name");
    var cat = RUMI_CATEGORIES.filter(function (c) { return c.id === it.category; })[0];
    $("#modalCat").textContent = (cat ? L(cat, "name") : "") + (it.badge ? "  ·  " + L(it, "badge") : "");
    $("#modalName").textContent = L(it, "name");
    $("#modalDesc").textContent = L(it, "desc");
    $("#modalMods").innerHTML = groupsOf(it).map(function (g) {
      var type = g.max === 1 ? "radio" : "checkbox";
      return '<fieldset class="mod-group" data-g="' + esc(g.id) + '" data-min="' + g.min + '"><legend>' + esc(L(g, "name")) +
        ' <small>(' + (g.min > 0 ? t("required") : t("optional")) + ")</small></legend>" +
        g.options.map(function (o) {
          return '<label class="mod-opt"><input type="' + type + '" name="g-' + esc(g.id) + '" value="' + esc(o.id) + '"> <span>' + esc(L(o, "name")) + "</span>" +
            (o.price ? " <em>+" + fmt(o.price) + "</em>" : "") + "</label>";
        }).join("") + "</fieldset>";
    }).join("");
    // a radio group that is optional can be un-ticked by tapping again
    $("#modalMods").querySelectorAll('input[type=radio]').forEach(function (r) {
      r.addEventListener("click", function () { if (r.dataset.was === "1") { r.checked = false; r.dataset.was = ""; } else { $("#modalMods").querySelectorAll('[name="' + r.name + '"]').forEach(function (x) { x.dataset.was = ""; }); r.dataset.was = "1"; } updateModalPrice(); });
    });
    $("#modalMods").onchange = updateModalPrice;
    $("#modalAdd").disabled = !!it.soldOut;
    $("#modalAdd").textContent = it.soldOut ? t("soldOut") : t("add");
    updateModalPrice();
    $("#modalScrim").hidden = false;
    requestAnimationFrame(function () { $("#modalScrim").classList.add("show"); });
    document.body.style.overflow = "hidden";
  }
  function modalMods() { return Array.prototype.map.call($("#modalMods").querySelectorAll("input:checked"), function (x) { return x.value; }); }
  function updateModalPrice() { if (modalId) $("#modalPrice").textContent = fmt(unit({ id: modalId, mods: modalMods() })); }
  function closeModal() {
    $("#modalScrim").classList.remove("show"); document.body.style.overflow = "";
    setTimeout(function () { $("#modalScrim").hidden = true; }, 300);
  }
  function modalAdd() {
    var missing = Array.prototype.filter.call($("#modalMods").querySelectorAll(".mod-group"), function (f) {
      return f.querySelectorAll("input:checked").length < Number(f.dataset.min);
    })[0];
    if (missing) { toast(t("choose") + esc(missing.querySelector("legend").firstChild.textContent)); return; }
    addLine(modalId, modalMods()); closeModal();
  }

  var toastT;
  function toast(html) { var x = $("#toast"); x.innerHTML = html; x.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { x.classList.remove("show"); }, 1800); }

  /* ---------- ordering ---------- */
  var arabicDigits = function (s) { return String(s).replace(/[٠-٩]/g, function (d) { return d.charCodeAt(0) - 1632; }); };
  function placeOrder(e) {
    e.preventDefault();
    var f = $("#orderForm"), err = $("#formErr");
    var v = { first: f.firstName.value.trim(), last: f.lastName.value.trim(), phone: arabicDigits(f.phone.value).replace(/[\s-]/g, "").replace(/^\+?968/, ""),
      plate: arabicDigits(f.carPlate.value).trim(), note: f.orderNotes.value.trim() };
    var msg = !v.first || !v.last ? t("errName") : !/^[279][0-9]{7}$/.test(v.phone) ? t("errPhone") : !v.plate ? t("errPlate") : !$("#consent").checked ? t("errConsent") : "";
    err.hidden = !msg; err.textContent = msg; if (msg || !CLOUD || !cart.length) return;
    var btn = $("#placeBtn"); btn.disabled = true; btn.textContent = t("sending");
    api("rpc/place_online_order", { p: { lang: lang, firstName: v.first, lastName: v.last, phone: v.phone, carPlate: v.plate, note: v.note, consent: true,
      lines: cart.map(function (l) { return { itemId: l.id, qty: l.qty, mods: l.mods }; }) } })
      .then(function (r) {
        localStorage.setItem("rumi_last_order", JSON.stringify({ id: r.id, code: r.code, total: r.total, at: Date.now() }));
        cart = []; saveCart(); syncCartUI(); f.orderNotes.value = ""; closeDrawer();
        showStatus(r.id, r.code, r.total, "pending");
      })
      .catch(function (x) {
        err.hidden = false;
        err.textContent = /too many|busy/.test(x.message) ? t("errBusy") : /phone/.test(x.message) ? t("errPhone") : /plate/.test(x.message) ? t("errPlate") : t("errSend");
      })
      .then(function () { btn.disabled = false; btn.textContent = t("place"); });
  }
  var pollT;
  function showStatus(id, code, total, status) {
    var key = status === "accepted" ? "Accepted" : status === "rejected" ? "Rejected" : "Pending";
    $("#stTitle").textContent = t("st" + key); $("#stText").textContent = t("st" + key + "Text");
    $("#stCode").textContent = code; $("#stTotal").textContent = fmt(total);
    $("#statusScrim").hidden = false; $("#statusScrim").dataset.status = status;
    clearTimeout(pollT);
    if (status === "pending" || status === "accepted") {
      pollT = setTimeout(function () {
        api("rpc/online_order_status", { p_id: id }).then(function (r) { if (r) showStatus(id, r.code, r.total, r.status); })
          .catch(function () { showStatus(id, code, total, status); });
      }, 5000);
    }
  }

  /* ---------- wiring ---------- */
  function wire() {
    var hdr = $("#siteHeader");
    window.addEventListener("scroll", function () { hdr.classList.toggle("scrolled", window.scrollY > 8); }, { passive: true });
    $("#langBtn").addEventListener("click", function () { lang = lang === "ar" ? "en" : "ar"; localStorage.setItem("rumi_lang", lang); applyLang(); if (modalId && !$("#modalScrim").hidden) openModal(modalId); });
    $("#openCart").addEventListener("click", openDrawer);
    $("#fabCart").addEventListener("click", openDrawer);
    $("#closeCart").addEventListener("click", closeDrawer);
    $("#drawerScrim").addEventListener("click", closeDrawer);
    $("#clearCart").addEventListener("click", function () { cart = []; saveCart(); syncCartUI(); });
    $("#orderForm").addEventListener("submit", placeOrder);
    $("#modalClose").addEventListener("click", closeModal);
    $("#modalScrim").addEventListener("click", function (e) { if (e.target === $("#modalScrim")) closeModal(); });
    $("#modalAdd").addEventListener("click", modalAdd);
    $("#stClose").addEventListener("click", function () { clearTimeout(pollT); $("#statusScrim").hidden = true; if ($("#statusScrim").dataset.status !== "pending") localStorage.removeItem("rumi_last_order"); });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (!$("#modalScrim").hidden) closeModal(); else if ($("#cartDrawer").classList.contains("open")) closeDrawer();
    });
    var si = $("#searchInput");
    si.addEventListener("input", function () { query = si.value; $("#clearSearch").hidden = !query; renderMenu(); });
    $("#clearSearch").addEventListener("click", function () { si.value = ""; query = ""; $("#clearSearch").hidden = true; renderMenu(); si.focus(); });
    $("#exploreBtn").addEventListener("click", function () { $("#menuHeading").scrollIntoView({ behavior: "smooth" }); });
    var navs = document.querySelectorAll(".bn-item");
    navs.forEach(function (b) {
      b.addEventListener("click", function () {
        var n = b.getAttribute("data-nav");
        navs.forEach(function (x) { x.classList.remove("is-active"); }); b.classList.add("is-active");
        if (n === "cart") return openDrawer();
        if (n === "search") { si.focus(); return scrollToEl($(".search-wrap")); }
        scrollToEl(n === "menu" ? $("#menuHeading") : $("#top"));
      });
    });
    $("#instaLink").href = RUMI_CONFIG.instagram; $("#mapsLink").href = RUMI_CONFIG.maps;
    $("#year").textContent = new Date().getFullYear();
    var ph = $("#footerPhone"); ph.textContent = "☎ " + RUMI_CONFIG.phone; ph.href = "tel:" + RUMI_CONFIG.phone; ph.dir = "ltr";
  }
  function scrollToEl(e) { if (e) e.scrollIntoView({ behavior: "smooth", block: "start" }); }

  function initHero() {
    var feat = RUMI_ITEMS.filter(function (i) { return i.cover; }).slice(0, 4);
    var slides = [{ img: RUMI_CONFIG.heroImage, cover: true, name: "Rumi Café" }].concat(feat);
    var car = $("#heroCarousel"), dots = $("#heroDots");
    slides.forEach(function (it, i) {
      var s = el("div", "hero-slide" + (i === 0 ? " active" : ""));
      s.innerHTML = '<img class="' + (it.cover ? "cover" : "") + '" src="' + esc(it.img) + '" alt="' + esc(it.name) + '">';
      car.appendChild(s); dots.appendChild(el("i", i === 0 ? "on" : ""));
    });
    var ss = car.querySelectorAll(".hero-slide"), ds = dots.querySelectorAll("i"), cur = 0;
    if (ss.length < 2 || window.matchMedia("(prefers-reduced-motion:reduce)").matches) return;
    setInterval(function () { ss[cur].classList.remove("active"); ds[cur].classList.remove("on"); cur = (cur + 1) % ss.length; ss[cur].classList.add("active"); ds[cur].classList.add("on"); }, 3200);
  }

  /* ---------- init ---------- */
  wire(); initHero(); loadCart(); applyLang();
  loadLiveMenu().then(function () { loadCart(); applyLang(); });
  // resume an order placed in the last 2 hours (e.g. the customer refreshed the page)
  try {
    var last = JSON.parse(localStorage.getItem("rumi_last_order"));
    if (CLOUD && last && Date.now() - last.at < 7200000) showStatus(last.id, last.code, last.total, "pending");
  } catch (e) {}
})();
