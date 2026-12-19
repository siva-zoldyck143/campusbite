/* CampusBite - Interactive App Logic */
(function () {
  "use strict";

  const STORAGE_KEY = "campusbite_state_v1";

  const STATUS_META = {
    placed: { label: "Placed", step: 0, msg: "Waiting for canteen confirmation" },
    accepted: { label: "Accepted", step: 1, msg: "Order accepted by kitchen" },
    preparing: { label: "Preparing", step: 2, msg: "Chef is freshly preparing your food" },
    ready: { label: "Ready", step: 3, msg: "Packed & waiting for pickup" },
    out_for_delivery: { label: "On the Way", step: 3, msg: "Runner is heading to your spot" },
    delivered: { label: "Delivered", step: 4, msg: "Enjoy your meal!" },
    rejected: { label: "Rejected", step: -1, msg: "Refunded to Campus Wallet" },
  };

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createDefaultState() {
    return {
      role: "student", // student | canteen | runner
      studentTab: "explore", // explore | orders | profile
      canteenTab: "orders", // orders | menu
      canteenFilter: "all",
      canteenQueueTab: "new", // new | preparing | ready | done
      selectedCanteen: "all",
      selectedCategory: "all",
      vegOnly: false,
      searchQuery: "",
      student: deepClone(INITIAL_STUDENT),
      runner: deepClone(INITIAL_RUNNER),
      menu: deepClone(MENU_ITEMS),
      orders: deepClone(INITIAL_ORDERS),
      cart: {
        canteenId: null,
        items: {}, // { [itemId]: qty }
        mode: "delivery", // delivery | pickup
        promoCode: "",
        paymentMethod: "UPI", // UPI | Campus Wallet | Cash
        cookingNote: "",
      },
      nextOrderNum: 1043,
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      return { ...createDefaultState(), ...parsed };
    } catch {
      return createDefaultState();
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getCanteen(id) {
    return CANTEENS.find((c) => c.id === id) || CANTEENS[0];
  }

  function getSpot(id) {
    return CAMPUS_SPOTS.find((s) => s.id === id) || CAMPUS_SPOTS[0];
  }

  function getMenuItem(id) {
    return state.menu.find((m) => m.id === id);
  }

  function timeAgo(ts) {
    const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000));
    if (diffMin < 1) return "Just now";
    if (diffMin < 60) return `${diffMin}m ago`;
    const hr = Math.floor(diffMin / 60);
    return `${hr}h ${diffMin % 60}m ago`;
  }

  function showToast(msg, type = "default") {
    const stack = document.getElementById("toastStack");
    if (!stack) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translateY(-8px)";
      el.style.transition = "all 0.2s ease";
      setTimeout(() => el.remove(), 220);
    }, 2600);
  }

  /* Cart Calculations */
  function getCartEntries() {
    const entries = [];
    for (const [id, qty] of Object.entries(state.cart.items || {})) {
      if (qty > 0) {
        const item = getMenuItem(id);
        if (item) entries.push({ item, qty });
      }
    }
    return entries;
  }

  function getCartTotals() {
    const entries = getCartEntries();
    const count = entries.reduce((sum, e) => sum + e.qty, 0);
    const subtotal = entries.reduce((sum, e) => sum + e.item.price * e.qty, 0);
    const baseDelivery = state.cart.mode === "delivery" && subtotal > 0 && subtotal < 120 ? 10 : 0;

    let discount = 0;
    let deliveryFee = baseDelivery;
    let appliedPromo = null;
    let promoError = "";

    const code = (state.cart.promoCode || "").trim().toUpperCase();
    if (code) {
      const promo = PROMO_CODES[code];
      if (!promo) {
        promoError = "Invalid coupon code";
      } else if (subtotal < promo.minOrder) {
        promoError = `Add ₹${promo.minOrder - subtotal} more to use ${code}`;
      } else {
        appliedPromo = promo;
        if (promo.type === "percent") {
          discount = Math.min(Math.round((subtotal * promo.value) / 100), promo.maxDiscount);
        } else if (promo.type === "flat") {
          discount = Math.min(promo.value, subtotal);
        } else if (promo.type === "delivery") {
          if (state.cart.mode === "delivery") {
            deliveryFee = 0;
            discount = baseDelivery;
          } else {
            promoError = "Pickup is already free!";
          }
        }
      }
    }

    const effectiveDiscount = appliedPromo && appliedPromo.type === "delivery" ? 0 : discount;
    const total = Math.max(0, subtotal - effectiveDiscount + deliveryFee);

    return {
      entries,
      count,
      subtotal,
      baseDelivery,
      deliveryFee,
      discount: effectiveDiscount,
      savedDelivery: baseDelivery - deliveryFee,
      total,
      appliedPromo,
      promoError,
    };
  }

  function addToCart(itemId) {
    const item = getMenuItem(itemId);
    if (!item || !item.inStock) {
      showToast("This item is currently sold out", "error");
      return;
    }

    const existingCount = getCartTotals().count;
    if (existingCount > 0 && state.cart.canteenId && state.cart.canteenId !== item.canteenId) {
      const oldCanteen = getCanteen(state.cart.canteenId).name;
      const newCanteen = getCanteen(item.canteenId).name;
      const ok = window.confirm(
        `Your tray has items from ${oldCanteen}.\nClear tray and start a fresh order from ${newCanteen}?`
      );
      if (!ok) return;
      state.cart.items = {};
      state.cart.promoCode = "";
    }

    state.cart.canteenId = item.canteenId;
    state.cart.items[itemId] = (state.cart.items[itemId] || 0) + 1;
    saveState();
    renderAll();
    showToast(`Added ${item.name}`);
  }

  function updateCartQty(itemId, delta) {
    const current = state.cart.items[itemId] || 0;
    const next = current + delta;
    if (next <= 0) {
      delete state.cart.items[itemId];
    } else {
      state.cart.items[itemId] = next;
    }
    if (Object.keys(state.cart.items).length === 0) {
      state.cart.canteenId = null;
      state.cart.promoCode = "";
    }
    saveState();
    renderAll();
    if (!document.getElementById("cartModal").hidden) {
      renderCartDrawer();
    }
  }

  /* Update Top Badges & Nav */
  function updateChrome() {
    document.querySelectorAll(".role-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.role === state.role);
    });

    const newForCanteen = state.orders.filter(
      (o) => o.status === "placed" || o.status === "accepted" || o.status === "preparing"
    ).length;
    const canteenBadge = document.getElementById("canteenBadge");
    canteenBadge.hidden = newForCanteen === 0;
    canteenBadge.textContent = String(newForCanteen);

    const readyForRunner = state.orders.filter(
      (o) => o.mode === "delivery" && (o.status === "ready" || o.status === "out_for_delivery")
    ).length;
    const runnerBadge = document.getElementById("runnerBadge");
    runnerBadge.hidden = readyForRunner === 0;
    runnerBadge.textContent = String(readyForRunner);

    const isStudent = state.role === "student";
    document.getElementById("studentBottomNav").hidden = !isStudent;

    const totals = getCartTotals();
    const floatingWrap = document.getElementById("floatingCartWrap");
    floatingWrap.hidden = !(isStudent && state.studentTab === "explore" && totals.count > 0);

    if (totals.count > 0) {
      document.getElementById("fcCount").textContent = `${totals.count} item${totals.count > 1 ? "s" : ""}`;
      document.getElementById("fcTotal").textContent = `₹${totals.total}`;
      document.getElementById("fcCanteen").textContent = `From ${getCanteen(state.cart.canteenId).name}`;
    }

    const bnavCartCount = document.getElementById("bnavCartCount");
    bnavCartCount.hidden = totals.count === 0;
    bnavCartCount.textContent = String(totals.count);

    const hasLiveMine = state.orders.some(
      (o) => o.isMine && !["delivered", "rejected"].includes(o.status)
    );
    document.getElementById("liveOrderDot").hidden = !hasLiveMine;

    document.querySelectorAll(".bnav-btn").forEach((btn) => {
      if (btn.dataset.tab === "cart") {
        btn.classList.remove("active");
      } else {
        btn.classList.toggle("active", btn.dataset.tab === state.studentTab);
      }
    });
  }

  /* ================= STUDENT VIEWS ================= */
  function renderStudentView(container) {
    if (state.studentTab === "orders") {
      renderStudentOrders(container);
      return;
    }
    if (state.studentTab === "profile") {
      renderStudentProfile(container);
      return;
    }
    renderStudentExplore(container);
  }

  function getDishSearchScore(item, canteen, rawQuery) {
    const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return 1;

    const name = item.name.toLowerCase();
    const desc = item.desc.toLowerCase();
    const cName = canteen.name.toLowerCase();

    const categoryKeywords = {
      tiffin: ["tiffin", "breakfast", "south indian"],
      meals: ["meal", "meals", "lunch", "dinner", "rice"],
      snacks: ["snack", "snacks", "chaat", "evening"],
      drinks: ["drink", "drinks", "beverage", "beverages", "cool"],
      desserts: ["dessert", "desserts", "sweet", "sweets", "bakery"],
    };

    const metaTokens = [...(categoryKeywords[item.category] || [])];
    if (item.veg) metaTokens.push("veg", "vegetarian");
    else metaTokens.push("nonveg", "non-veg");
    if (item.bestseller) metaTokens.push("bestseller", "popular");

    // Treat "non veg" as a dietary match even when typed with a space
    const normalizedQuery = rawQuery.trim().toLowerCase();
    const isNonVegPhrase = normalizedQuery.includes("non veg") || normalizedQuery.includes("non-veg");
    if (isNonVegPhrase && item.veg) return 0;

    let totalScore = 0;
    for (const tok of tokens) {
      if ((tok === "non" || tok === "veg") && isNonVegPhrase && !item.veg) {
        totalScore += 30;
        continue;
      }

      if (name.includes(tok)) {
        totalScore += name.startsWith(tok) ? 140 : 100;
      } else if (desc.includes(tok)) {
        totalScore += 55;
      } else if (metaTokens.some((k) => k === tok || (tok.length >= 4 && k.includes(tok)))) {
        totalScore += 35;
      } else if (cName.includes(tok) && !["chai", "juice", "coffee", "maggi", "tea"].includes(tok)) {
        // Avoid dragging unrelated items from a canteen when searching generic food words
        totalScore += 18;
      } else {
        return 0;
      }
    }

    return totalScore;
  }

  function matchesQuery(haystack, rawQuery) {
    const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return true;
    return tokens.every((tok) => haystack.includes(tok));
  }

  function highlightMatch(text, rawQuery) {
    const safe = esc(text);
    const tokens = rawQuery
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!tokens.length) return safe;
    const re = new RegExp(`(${tokens.join("|")})`, "gi");
    return safe.replace(re, '<mark class="search-hl">$1</mark>');
  }

  function renderDishCardHtml(item, rawQuery = "") {
    const qty = state.cart.items[item.id] || 0;
    const canteen = getCanteen(item.canteenId);
    return `
      <article class="dish-card ${!item.inStock ? "sold-out" : ""}">
        <div class="dish-top">
          <div class="dish-art" style="background:${item.tint || "#F7F3EE"}">
            <span>${item.emoji || "🍽️"}</span>
          </div>
          <div class="dish-info">
            <div class="dish-flags">
              <span class="veg-dot ${item.veg ? "" : "nonveg"}" title="${item.veg ? "Vegetarian" : "Non-Vegetarian"}"></span>
              ${item.bestseller ? `<span class="tag tag-bestseller">Bestseller</span>` : ""}
              ${!item.inStock ? `<span class="tag tag-soldout">Sold Out</span>` : ""}
            </div>
            <h3 class="dish-name">${highlightMatch(item.name, rawQuery)}</h3>
            <div class="dish-canteen">${highlightMatch(canteen.name, rawQuery)}</div>
            <p class="dish-desc">${highlightMatch(item.desc, rawQuery)}</p>
          </div>
        </div>
        <div class="dish-bottom">
          <div class="price-wrap">
            <span class="dish-price">₹${item.price}</span>
            <span class="dish-meta-mini">★ ${item.rating} • ${item.prepTime} min</span>
          </div>
          ${
            !item.inStock
              ? `<button class="btn-add" disabled type="button">SOLD OUT</button>`
              : qty > 0
              ? `
                <div class="qty-stepper">
                  <button type="button" data-dec="${esc(item.id)}" aria-label="Decrease quantity">−</button>
                  <span>${qty}</span>
                  <button type="button" data-inc="${esc(item.id)}" aria-label="Increase quantity">+</button>
                </div>
              `
              : `<button class="btn-add" type="button" data-add="${esc(item.id)}">ADD +</button>`
          }
        </div>
      </article>
    `;
  }

  function renderStudentExplore(container) {
    const spot = getSpot(state.student.selectedSpotId);

    // Keep toolbar mounted so typing in #menuSearchInput never loses focus or IME state
    let dynamicWrap = container.querySelector("#exploreDynamic");
    if (!dynamicWrap || !container.querySelector("#menuSearchInput")) {
      container.innerHTML = `
        <div class="student-toolbar">
          <button class="spot-pill" id="openSpotModalBtn" type="button">
            <span class="spot-pin">📍</span>
            <span class="spot-meta">
              <span class="spot-label">Deliver to ▾</span>
              <span class="spot-name" id="toolbarSpotName"></span>
              <span class="spot-note" id="toolbarSpotNote"></span>
            </span>
          </button>

          <div class="search-box">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input type="search" id="menuSearchInput" placeholder="Search dosa, maggi, biryani, chai, veg..." autocomplete="off" value="${esc(state.searchQuery)}" />
            <button class="search-clear" id="clearSearchBtn" type="button" aria-label="Clear search" ${state.searchQuery ? "" : "hidden"}>✕</button>
          </div>
        </div>
        <div id="exploreDynamic"></div>
      `;

      document.getElementById("openSpotModalBtn").addEventListener("click", openSpotModal);

      const searchInput = document.getElementById("menuSearchInput");
      const clearBtn = document.getElementById("clearSearchBtn");

      searchInput.addEventListener("input", (e) => {
        state.searchQuery = e.target.value;
        clearBtn.hidden = !state.searchQuery;
        saveState();
        renderExploreResults(document.getElementById("exploreDynamic"));
      });

      searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && state.searchQuery) {
          state.searchQuery = "";
          searchInput.value = "";
          clearBtn.hidden = true;
          saveState();
          renderExploreResults(document.getElementById("exploreDynamic"));
        } else if (e.key === "Enter") {
          e.preventDefault();
          const target = document.getElementById("exploreDynamic");
          if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });

      clearBtn.addEventListener("click", () => {
        state.searchQuery = "";
        searchInput.value = "";
        clearBtn.hidden = true;
        saveState();
        renderExploreResults(document.getElementById("exploreDynamic"));
        searchInput.focus();
      });

      dynamicWrap = container.querySelector("#exploreDynamic");
    }

    // Update toolbar spot & input sync without destroying input element
    const spotNameEl = container.querySelector("#toolbarSpotName");
    const spotNoteEl = container.querySelector("#toolbarSpotNote");
    if (spotNameEl) spotNameEl.textContent = spot.name;
    if (spotNoteEl) spotNoteEl.textContent = `${state.student.roomNote || spot.defaultNote} • ~${spot.walkTime}`;

    const searchInputEl = container.querySelector("#menuSearchInput");
    const clearBtnEl = container.querySelector("#clearSearchBtn");
    if (searchInputEl && document.activeElement !== searchInputEl && searchInputEl.value !== state.searchQuery) {
      searchInputEl.value = state.searchQuery;
    }
    if (clearBtnEl) clearBtnEl.hidden = !state.searchQuery;

    renderExploreResults(dynamicWrap);
  }

  function renderExploreResults(target) {
    if (!target) return;
    const rawQuery = state.searchQuery.trim();
    const isSearching = rawQuery.length > 0;
    const liveMine = state.orders.find(
      (o) => o.isMine && !["delivered", "rejected"].includes(o.status)
    );

    const activeOrderHtml = liveMine
      ? `
        <div class="active-order-banner" id="jumpLiveOrder" role="button" tabindex="0">
          <div class="aob-left">
            <span class="pulse-dot"></span>
            <div>
              <div class="aob-title">Live Order ${esc(liveMine.id)} • ${esc(STATUS_META[liveMine.status].label)}</div>
              <div class="aob-sub">${esc(liveMine.canteenName)} • ${esc(STATUS_META[liveMine.status].msg)} • OTP ${esc(liveMine.otp)}</div>
            </div>
          </div>
          <span class="aob-cta">Track →</span>
        </div>
      `
      : "";

    // Filter dishes: while searching, rank across ALL canteens & categories so users don't hit hidden filter traps
    let filteredMenu;
    if (isSearching) {
      filteredMenu = state.menu
        .filter((item) => !state.vegOnly || item.veg)
        .map((item) => ({ item, score: getDishSearchScore(item, getCanteen(item.canteenId), rawQuery) }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((entry) => entry.item);
    } else {
      filteredMenu = state.menu.filter((item) => {
        if (state.vegOnly && !item.veg) return false;
        if (state.selectedCanteen !== "all" && item.canteenId !== state.selectedCanteen) return false;
        if (state.selectedCategory !== "all" && item.category !== state.selectedCategory) return false;
        return true;
      });
    }

    const matchingCanteens = isSearching
      ? CANTEENS.filter((c) => {
          const hay = `${c.name} ${c.tagline} ${c.location}`.toLowerCase();
          return matchesQuery(hay, rawQuery);
        })
      : CANTEENS;

    const canteensHtml = matchingCanteens
      .map(
        (c) => `
          <button class="canteen-card ${state.selectedCanteen === c.id ? "active" : ""}" data-select-canteen="${esc(c.id)}" type="button">
            <div class="canteen-top" style="background: ${c.accent}">
              <span class="canteen-emoji">${c.icon}</span>
              <span class="canteen-rating">★ ${c.rating}</span>
            </div>
            <div class="canteen-body">
              <div class="canteen-name">${isSearching ? highlightMatch(c.name, rawQuery) : esc(c.name)}</div>
              <div class="canteen-tagline">${isSearching ? highlightMatch(c.tagline, rawQuery) : esc(c.tagline)}</div>
              <div class="canteen-meta">
                <span>⏱ ${esc(c.prepRange)}</span>
                <span class="muted">${esc(c.location)}</span>
              </div>
            </div>
          </button>
        `
      )
      .join("");

    const categoriesHtml = CATEGORIES.map(
      (cat) => `
        <button class="chip ${!isSearching && state.selectedCategory === cat.id ? "active" : ""}" data-cat="${esc(cat.id)}" type="button">
          <span>${cat.icon}</span>
          <span>${esc(cat.label)}</span>
        </button>
      `
    ).join("");

    const quickTerms = ["Dosa", "Maggi", "Biryani", "Coffee", "Roll", "Juice", "Snacks"];

    const menuHtml = filteredMenu.length
      ? filteredMenu.map((item) => renderDishCardHtml(item, rawQuery)).join("")
      : `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <span class="empty-emoji">🔍</span>
          <h3>No dishes found${isSearching ? ` for "${esc(rawQuery)}"` : ""}</h3>
          <p>${
            isSearching
              ? state.vegOnly
                ? "Try turning off Veg Only or searching another keyword."
                : "Try searching one of these popular campus cravings:"
              : "Try switching back to all canteens or clearing filters."
          }</p>
          ${
            isSearching
              ? `
                <div class="search-suggestions">
                  ${quickTerms.map((t) => `<button class="chip" type="button" data-quick-search="${esc(t)}">${esc(t)}</button>`).join("")}
                </div>
              `
              : ""
          }
          <button class="btn btn-primary btn-sm" id="resetFiltersBtn" type="button" style="margin-top:12px;">Show All Dishes</button>
        </div>
      `;

    if (isSearching) {
      target.innerHTML = `
        <div class="search-status-bar">
          <div>
            <strong>${filteredMenu.length} dish${filteredMenu.length === 1 ? "" : "es"}</strong>
            <span class="muted"> matching "${esc(rawQuery)}"${state.vegOnly ? " (Veg Only)" : ""}</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <button class="chip veg-chip ${state.vegOnly ? "active" : ""}" id="vegToggleChip" type="button" style="padding:5px 12px;font-size:0.78rem;">
              <span class="veg-dot" style="border-color:${state.vegOnly ? "#fff" : "var(--green)"}"></span>
              <span>Veg Only</span>
            </button>
            <button class="section-link" id="resetFiltersBtn" type="button">Clear Search</button>
          </div>
        </div>

        <section class="menu-grid">${menuHtml}</section>

        ${
          matchingCanteens.length
            ? `
              <div class="section-head">
                <h2>Matching Canteens (${matchingCanteens.length})</h2>
              </div>
              <section class="canteen-grid">${canteensHtml}</section>
            `
            : ""
        }
      `;
    } else {
      target.innerHTML = `
        ${activeOrderHtml}

        <section class="hero-banner">
          <div>
            <span class="hero-eyebrow">⚡ CAMPUS EXPRESS DELIVERY</span>
            <h1>Skip the canteen queue. Delivered to your hostel & lab.</h1>
            <p>Order hot tiffin, biryani, Maggi & cold coffee from all 4 campus canteens. Free delivery above ₹120 or ₹0 Express Pickup!</p>
            <div class="hero-actions">
              <button class="coupon-chip" id="applyHeroPromoBtn" type="button">
                <span>USE: HOSTEL20</span>
                <span class="tiny">20% OFF</span>
              </button>
              <button class="btn btn-primary btn-sm" id="scrollMenuBtn" type="button">Order Now</button>
            </div>
          </div>
          <div class="hero-visual">
            <div class="hero-stat-card">
              <span class="hero-stat-emoji">⏱</span>
              <span class="hero-stat-val">10–15 min</span>
              <span class="hero-stat-lbl">Avg Drop Time</span>
            </div>
            <div class="hero-stat-card">
              <span class="hero-stat-emoji">🏫</span>
              <span class="hero-stat-val">8 Spots</span>
              <span class="hero-stat-lbl">Hostels & Labs</span>
            </div>
          </div>
        </section>

        <div class="section-head">
          <h2>Campus Canteens</h2>
          ${
            state.selectedCanteen !== "all"
              ? `<button class="section-link" id="showAllCanteensBtn" type="button">Show All (${CANTEENS.length})</button>`
              : `<span class="small muted">${CANTEENS.length} open now</span>`
          }
        </div>
        <section class="canteen-grid">${canteensHtml}</section>

        <div class="section-head" id="menuSectionAnchor">
          <h2>${state.selectedCanteen === "all" ? "Popular Across Campus" : esc(getCanteen(state.selectedCanteen).name)}</h2>
          <span class="small muted">${filteredMenu.length} dish${filteredMenu.length === 1 ? "" : "es"}</span>
        </div>

        <div class="filter-bar">
          <button class="chip veg-chip ${state.vegOnly ? "active" : ""}" id="vegToggleChip" type="button">
            <span class="veg-dot" style="border-color:${state.vegOnly ? "#fff" : "var(--green)"}"></span>
            <span>Veg Only</span>
          </button>
          ${categoriesHtml}
        </div>

        <section class="menu-grid">${menuHtml}</section>
      `;
    }

    // Bind dynamic results events
    const jumpLive = target.querySelector("#jumpLiveOrder");
    if (jumpLive) {
      jumpLive.addEventListener("click", () => {
        state.studentTab = "orders";
        saveState();
        renderAll();
      });
    }

    const promoBtn = target.querySelector("#applyHeroPromoBtn");
    if (promoBtn) {
      promoBtn.addEventListener("click", () => {
        state.cart.promoCode = "HOSTEL20";
        saveState();
        showToast("Coupon HOSTEL20 saved! Applied on orders ₹80+", "success");
      });
    }

    const scrollBtn = target.querySelector("#scrollMenuBtn");
    if (scrollBtn) {
      scrollBtn.addEventListener("click", () => {
        const anchor = document.getElementById("menuSectionAnchor");
        if (anchor) anchor.scrollIntoView({ behavior: "smooth" });
      });
    }

    const showAllBtn = target.querySelector("#showAllCanteensBtn");
    if (showAllBtn) {
      showAllBtn.addEventListener("click", () => {
        state.selectedCanteen = "all";
        saveState();
        renderExploreResults(target);
      });
    }

    target.querySelectorAll("[data-select-canteen]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.selectCanteen;
        state.selectedCanteen = !isSearching && state.selectedCanteen === cid ? "all" : cid;
        if (isSearching) {
          state.searchQuery = "";
          const si = document.getElementById("menuSearchInput");
          const cb = document.getElementById("clearSearchBtn");
          if (si) si.value = "";
          if (cb) cb.hidden = true;
        }
        saveState();
        renderExploreResults(target);
      });
    });

    const vegBtn = target.querySelector("#vegToggleChip");
    if (vegBtn) {
      vegBtn.addEventListener("click", () => {
        state.vegOnly = !state.vegOnly;
        saveState();
        renderExploreResults(target);
      });
    }

    target.querySelectorAll("[data-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedCategory = btn.dataset.cat;
        saveState();
        renderExploreResults(target);
      });
    });

    target.querySelectorAll("[data-quick-search]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.searchQuery = btn.dataset.quickSearch;
        const si = document.getElementById("menuSearchInput");
        const cb = document.getElementById("clearSearchBtn");
        if (si) si.value = state.searchQuery;
        if (cb) cb.hidden = false;
        saveState();
        renderExploreResults(target);
      });
    });

    target.querySelectorAll("#resetFiltersBtn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedCanteen = "all";
        state.selectedCategory = "all";
        state.vegOnly = false;
        state.searchQuery = "";
        const si = document.getElementById("menuSearchInput");
        const cb = document.getElementById("clearSearchBtn");
        if (si) si.value = "";
        if (cb) cb.hidden = true;
        saveState();
        renderExploreResults(target);
        if (si) si.focus();
      });
    });

    target.querySelectorAll("[data-add]").forEach((btn) => {
      btn.addEventListener("click", () => addToCart(btn.dataset.add));
    });
    target.querySelectorAll("[data-inc]").forEach((btn) => {
      btn.addEventListener("click", () => updateCartQty(btn.dataset.inc, 1));
    });
    target.querySelectorAll("[data-dec]").forEach((btn) => {
      btn.addEventListener("click", () => updateCartQty(btn.dataset.dec, -1));
    });
  }

  function renderStudentOrders(container) {
    const myOrders = state.orders
      .filter((o) => o.isMine)
      .sort((a, b) => b.createdAt - a.createdAt);

    const stepLabels = ["Placed", "Accepted", "Cooking", "On Way", "Delivered"];

    const listHtml = myOrders.length
      ? myOrders
          .map((o) => {
            const meta = STATUS_META[o.status] || STATUS_META.placed;
            const isActive = !["delivered", "rejected"].includes(o.status);
            const itemsSummary = o.items
              .map((it) => `${it.emoji || "•"} ${it.qty}× ${esc(it.name)}`)
              .join(", ");

            const stepperLabels = o.mode === "pickup" ? ["Placed", "Accepted", "Cooking", "Ready", "Picked Up"] : stepLabels;
            const stepperHtml =
              o.status === "rejected"
                ? `<div class="card" style="background:var(--red-soft);border-color:#fca5a5;margin:12px 0;">
                    <strong style="color:var(--red)">Order rejected by canteen</strong>
                    <div class="small muted">₹${o.total} has been refunded to your Campus Wallet.</div>
                  </div>`
                : `
                  <div class="stepper">
                    ${stepperLabels
                      .map((lbl, idx) => {
                        const cls = idx < meta.step ? "done" : idx === meta.step ? "current" : "";
                        return `
                          <div class="step-item ${cls}">
                            <div class="step-circle">${idx < meta.step ? "✓" : idx + 1}</div>
                            <span class="step-lbl">${lbl}</span>
                          </div>
                        `;
                      })
                      .join("")}
                  </div>
                `;

            return `
              <article class="order-card">
                <div class="order-head">
                  <div>
                    <div class="order-id">${esc(o.id)} • ${esc(o.canteenName)}</div>
                    <div class="small muted">${timeAgo(o.createdAt)} • ${o.mode === "pickup" ? "🏃 Express Pickup" : `📍 ${esc(o.spotName)} (${esc(o.roomNote)})`}</div>
                  </div>
                  <span class="status-pill status-${esc(o.status)}">${esc(meta.label)}</span>
                </div>

                ${stepperHtml}

                <div class="small" style="margin-bottom:8px;">${itemsSummary}</div>
                <div class="small muted">Payment: <strong>${esc(o.paymentMethod)}</strong> • Total: <strong style="color:var(--ink)">₹${o.total}</strong>${o.promoCode ? ` (Saved with ${esc(o.promoCode)})` : ""}</div>

                ${
                  isActive
                    ? `
                      <div class="otp-box">
                        <div>
                          <div class="tiny fw-800" style="color:var(--brand-dark);text-transform:uppercase;">${o.mode === "pickup" ? "Counter Pickup OTP" : "Delivery Handover OTP"}</div>
                          <div class="small muted">${o.runnerName ? `Runner: <strong>${esc(o.runnerName)}</strong> (${esc(o.runnerPhone)})` : meta.msg}</div>
                        </div>
                        <span class="otp-code">${esc(o.otp)}</span>
                      </div>
                      <div class="action-row">
                        <button class="btn btn-outline btn-sm" data-goto-role="${o.status === "ready" && o.mode === "delivery" ? "runner" : "canteen"}" type="button">
                          ${o.status === "ready" && o.mode === "delivery" ? "🚴 Simulate Runner Pickup" : "👨‍🍳 Simulate Kitchen Update"}
                        </button>
                        ${
                          o.mode === "pickup" && o.status === "ready"
                            ? `<button class="btn btn-success btn-sm" data-confirm-pickup="${esc(o.id)}" type="button">✓ Mark Picked Up</button>`
                            : ""
                        }
                      </div>
                    `
                    : `
                      <div class="action-row">
                        <button class="btn btn-primary btn-sm" data-reorder="${esc(o.id)}" type="button">↻ Reorder</button>
                      </div>
                    `
                }
              </article>
            `;
          })
          .join("")
      : `
        <div class="empty-state">
          <span class="empty-emoji">🍱</span>
          <h3>No orders yet</h3>
          <p>Hungry between lectures? Order from your favourite campus canteen!</p>
          <button class="btn btn-primary btn-sm" id="browseMenuBtn" type="button">Browse Menu</button>
        </div>
      `;

    container.innerHTML = `
      <div class="panel-header">
        <div>
          <h1>Your Orders</h1>
          <p class="muted small" style="margin:2px 0 0;">Live status syncs instantly with Canteen & Runner views</p>
        </div>
        <button class="btn btn-outline btn-sm" id="backExploreBtn" type="button">+ New Order</button>
      </div>
      ${listHtml}
    `;

    const backBtn = document.getElementById("backExploreBtn");
    if (backBtn) {
      backBtn.addEventListener("click", () => {
        state.studentTab = "explore";
        saveState();
        renderAll();
      });
    }
    const browseBtn = document.getElementById("browseMenuBtn");
    if (browseBtn) {
      browseBtn.addEventListener("click", () => {
        state.studentTab = "explore";
        saveState();
        renderAll();
      });
    }
    container.querySelectorAll("[data-goto-role]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.role = btn.dataset.gotoRole;
        if (state.role === "canteen") state.canteenTab = "orders";
        saveState();
        renderAll();
      });
    });
    container.querySelectorAll("[data-confirm-pickup]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const order = state.orders.find((o) => o.id === btn.dataset.confirmPickup);
        if (order) {
          order.status = "delivered";
          order.updatedAt = Date.now();
          saveState();
          renderAll();
          showToast(`Order ${order.id} picked up! Enjoy!`, "success");
        }
      });
    });
    container.querySelectorAll("[data-reorder]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const order = state.orders.find((o) => o.id === btn.dataset.reorder);
        if (!order) return;
        state.cart.canteenId = order.canteenId;
        state.cart.items = {};
        order.items.forEach((it) => {
          const liveItem = getMenuItem(it.id);
          if (liveItem && liveItem.inStock) {
            state.cart.items[it.id] = it.qty;
          }
        });
        saveState();
        renderAll();
        if (getCartTotals().count > 0) {
          openCartModal();
          showToast("Items added to your tray!", "success");
        } else {
          showToast("Those dishes are currently sold out", "error");
        }
      });
    });
  }

  function renderStudentProfile(container) {
    const myOrders = state.orders.filter((o) => o.isMine);
    const totalSaved = myOrders.reduce((s, o) => s + (o.discount || 0), 0);
    const spot = getSpot(state.student.selectedSpotId);

    container.innerHTML = `
      <div class="panel-header">
        <div>
          <h1>Student Profile & Wallet</h1>
          <p class="muted small" style="margin:2px 0 0;">${esc(state.student.dept)} • Reg No: ${esc(state.student.regNo)}</p>
        </div>
      </div>

      <div class="wallet-card">
        <div class="small" style="opacity:0.8;">CampusBite Wallet Balance</div>
        <div class="wallet-bal">₹${state.student.walletBalance}</div>
        <div class="action-row" style="margin-top:0;">
          <button class="btn btn-primary btn-sm" data-topup="100" type="button">+ ₹100</button>
          <button class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.14);color:#fff;border-color:rgba(255,255,255,0.35);" data-topup="250" type="button">+ ₹250</button>
          <button class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.14);color:#fff;border-color:rgba(255,255,255,0.35);" data-topup="500" type="button">+ ₹500</button>
        </div>
      </div>

      <div class="kpi-grid" style="grid-template-columns: repeat(2, 1fr);">
        <div class="kpi-card">
          <div class="kpi-label">Orders Placed</div>
          <div class="kpi-value">${myOrders.length}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Coupon Savings</div>
          <div class="kpi-value kpi-accent">₹${totalSaved}</div>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;">Default Delivery Details</h3>
        <form id="profileForm" class="form-stack">
          <div class="form-row">
            <label class="field">
              <span>Full Name</span>
              <input type="text" name="name" value="${esc(state.student.name)}" required />
            </label>
            <label class="field">
              <span>Register Number</span>
              <input type="text" name="regNo" value="${esc(state.student.regNo)}" required />
            </label>
          </div>
          <div class="form-row">
            <label class="field">
              <span>Campus Drop Spot</span>
              <select name="spotId">
                ${CAMPUS_SPOTS.map((s) => `<option value="${esc(s.id)}" ${s.id === spot.id ? "selected" : ""}>${esc(s.name)} (${esc(s.zone)})</option>`).join("")}
              </select>
            </label>
            <label class="field">
              <span>Room / Landmark</span>
              <input type="text" name="roomNote" value="${esc(state.student.roomNote)}" placeholder="e.g. Room 204" />
            </label>
          </div>
          <button class="btn btn-dark btn-sm" type="submit" style="align-self:flex-start;">Save Details</button>
        </form>
      </div>

      <div class="card">
        <h3 style="margin:0 0 8px;">Available Promo Codes</h3>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${Object.values(PROMO_CODES)
            .map(
              (p) => `
                <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:var(--surface-soft);border-radius:10px;">
                  <div>
                    <div class="fw-800 small">${esc(p.code)}</div>
                    <div class="tiny muted">${esc(p.desc)}</div>
                  </div>
                  <button class="btn btn-outline btn-sm" data-use-promo="${esc(p.code)}" type="button">Apply</button>
                </div>
              `
            )
            .join("")}
        </div>
      </div>

      <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div>
          <div class="fw-800 small">Reset Demo Data</div>
          <div class="tiny muted">Restore original sample menu, orders & ₹350 wallet balance</div>
        </div>
        <button class="btn btn-danger-soft btn-sm" id="resetDemoBtn" type="button">Reset App</button>
      </div>
    `;

    container.querySelectorAll("[data-topup]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const amt = Number(btn.dataset.topup);
        state.student.walletBalance += amt;
        saveState();
        renderStudentProfile(container);
        showToast(`₹${amt} added to Campus Wallet!`, "success");
      });
    });

    document.getElementById("profileForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      state.student.name = String(fd.get("name") || "").trim() || state.student.name;
      state.student.regNo = String(fd.get("regNo") || "").trim() || state.student.regNo;
      state.student.selectedSpotId = String(fd.get("spotId"));
      state.student.roomNote = String(fd.get("roomNote") || "").trim();
      saveState();
      showToast("Profile updated!", "success");
    });

    container.querySelectorAll("[data-use-promo]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.cart.promoCode = btn.dataset.usePromo;
        saveState();
        showToast(`Promo ${btn.dataset.usePromo} selected for checkout!`, "success");
      });
    });

    document.getElementById("resetDemoBtn").addEventListener("click", () => {
      const ok = window.confirm("Reset all orders, menu changes, and wallet balance back to default?");
      if (!ok) return;
      state = createDefaultState();
      saveState();
      renderAll();
      showToast("Demo data reset!");
    });
  }

  /* ================= CANTEEN DASHBOARD ================= */
  function renderCanteenView(container) {
    const scopedOrders = state.orders
      .filter((o) => state.canteenFilter === "all" || o.canteenId === state.canteenFilter)
      .sort((a, b) => b.createdAt - a.createdAt);

    const newCount = scopedOrders.filter((o) => o.status === "placed").length;
    const prepCount = scopedOrders.filter((o) => o.status === "accepted" || o.status === "preparing").length;
    const readyCount = scopedOrders.filter((o) => o.status === "ready" || o.status === "out_for_delivery").length;
    const revenue = scopedOrders
      .filter((o) => o.status !== "rejected")
      .reduce((sum, o) => sum + o.total, 0);

    const queueMap = {
      new: scopedOrders.filter((o) => o.status === "placed"),
      preparing: scopedOrders.filter((o) => o.status === "accepted" || o.status === "preparing"),
      ready: scopedOrders.filter((o) => o.status === "ready" || o.status === "out_for_delivery"),
      done: scopedOrders.filter((o) => o.status === "delivered" || o.status === "rejected"),
    };

    const currentQueue = queueMap[state.canteenQueueTab] || [];

    let bodyHtml = "";
    if (state.canteenTab === "orders") {
      const ordersHtml = currentQueue.length
        ? currentQueue
            .map((o) => {
              const itemsText = o.items
                .map((it) => `<div><strong>${it.qty}×</strong> ${esc(it.name)} <span class="muted">₹${it.price * it.qty}</span></div>`)
                .join("");

              let actions = "";
              if (o.status === "placed") {
                actions = `
                  <button class="btn btn-primary btn-sm" data-canteen-status="${esc(o.id)}:preparing" type="button">✓ Accept & Start Cooking</button>
                  <button class="btn btn-danger-soft btn-sm" data-canteen-reject="${esc(o.id)}" type="button">Reject</button>
                `;
              } else if (o.status === "accepted" || o.status === "preparing") {
                actions = `
                  <button class="btn btn-success btn-sm" data-canteen-status="${esc(o.id)}:ready" type="button">📦 Mark Ready for Pickup</button>
                `;
              } else if (o.status === "ready" && o.mode === "pickup") {
                actions = `
                  <button class="btn btn-dark btn-sm" data-canteen-status="${esc(o.id)}:delivered" type="button">Verify OTP ${esc(o.otp)} & Handover</button>
                `;
              } else if (o.status === "ready" && o.mode === "delivery") {
                actions = `<span class="small muted">Waiting for a delivery runner to claim pickup…</span>`;
              }

              return `
                <article class="order-card">
                  <div class="order-head">
                    <div>
                      <div class="order-id">${esc(o.id)} • ${esc(o.studentName)} <span class="tiny muted">(${esc(o.regNo)})</span></div>
                      <div class="small muted">${esc(o.canteenName)} • ${timeAgo(o.createdAt)}</div>
                    </div>
                    <span class="status-pill status-${esc(o.status)}">${esc(STATUS_META[o.status].label)}</span>
                  </div>

                  <div style="font-size:0.88rem;padding:10px 12px;background:var(--surface-soft);border-radius:10px;margin-bottom:8px;">
                    ${itemsText}
                  </div>
                  <div class="small muted">
                    ${o.mode === "pickup" ? "🏃 Express Counter Pickup" : `🚴 Drop: <strong>${esc(o.spotName)}</strong> (${esc(o.roomNote)})`}
                    • ${esc(o.paymentMethod)} • <strong style="color:var(--ink)">₹${o.total}</strong>
                    ${o.cookingNote ? `<br/>📝 Note: <em>${esc(o.cookingNote)}</em>` : ""}
                  </div>
                  ${actions ? `<div class="action-row">${actions}</div>` : ""}
                </article>
              `;
            })
            .join("")
        : `
          <div class="empty-state">
            <span class="empty-emoji">👨‍🍳</span>
            <h3>Queue is clear</h3>
            <p>No orders in the "${esc(state.canteenQueueTab)}" column right now.</p>
          </div>
        `;

      bodyHtml = `
        <div class="tab-pills" style="margin-bottom:14px;">
          <button class="tab-pill ${state.canteenQueueTab === "new" ? "active" : ""}" data-qtab="new" type="button">New (${queueMap.new.length})</button>
          <button class="tab-pill ${state.canteenQueueTab === "preparing" ? "active" : ""}" data-qtab="preparing" type="button">Preparing (${queueMap.preparing.length})</button>
          <button class="tab-pill ${state.canteenQueueTab === "ready" ? "active" : ""}" data-qtab="ready" type="button">Ready / Out (${queueMap.ready.length})</button>
          <button class="tab-pill ${state.canteenQueueTab === "done" ? "active" : ""}" data-qtab="done" type="button">Completed (${queueMap.done.length})</button>
        </div>
        ${ordersHtml}
      `;
    } else {
      const scopedMenu = state.menu.filter(
        (m) => state.canteenFilter === "all" || m.canteenId === state.canteenFilter
      );
      bodyHtml = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <span class="small muted">${scopedMenu.length} dishes listed</span>
          <button class="btn btn-primary btn-sm" id="openAddItemBtn" type="button">+ Add New Dish</button>
        </div>
        ${scopedMenu
          .map(
            (item) => `
              <div class="manage-item">
                <div class="manage-left">
                  <div class="manage-emoji" style="background:${item.tint || "#F7F3EE"}">${item.emoji || "🍽️"}</div>
                  <div>
                    <div class="fw-800 small">${esc(item.name)} <span class="muted">• ₹${item.price}</span></div>
                    <div class="tiny muted">${esc(getCanteen(item.canteenId).name)} • ${item.prepTime} min</div>
                  </div>
                </div>
                <button class="switch ${item.inStock ? "on" : ""}" data-toggle-stock="${esc(item.id)}" type="button" aria-label="Toggle availability">
                  <span class="tiny" style="color:${item.inStock ? "var(--green)" : "var(--red)"}">${item.inStock ? "In Stock" : "Sold Out"}</span>
                  <span class="switch-track"></span>
                </button>
              </div>
            `
          )
          .join("")}
      `;
    }

    container.innerHTML = `
      <div class="panel-header">
        <div>
          <h1>Canteen Kitchen Dashboard</h1>
          <p class="muted small" style="margin:2px 0 0;">Accept incoming student orders & manage live stock</p>
        </div>
        <select id="canteenFilterSelect" class="btn btn-outline btn-sm" aria-label="Filter canteen">
          <option value="all" ${state.canteenFilter === "all" ? "selected" : ""}>All Canteens (4)</option>
          ${CANTEENS.map((c) => `<option value="${esc(c.id)}" ${state.canteenFilter === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
        </select>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">New Incoming</div>
          <div class="kpi-value kpi-accent">${newCount}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Preparing Now</div>
          <div class="kpi-value">${prepCount}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Ready / Out</div>
          <div class="kpi-value">${readyCount}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Today's Revenue</div>
          <div class="kpi-value">₹${revenue}</div>
        </div>
      </div>

      <div class="segmented" style="max-width:340px;">
        <button class="${state.canteenTab === "orders" ? "active" : ""}" data-ctab="orders" type="button">Order Queue</button>
        <button class="${state.canteenTab === "menu" ? "active" : ""}" data-ctab="menu" type="button">Menu & Stock</button>
      </div>

      ${bodyHtml}
    `;

    document.getElementById("canteenFilterSelect").addEventListener("change", (e) => {
      state.canteenFilter = e.target.value;
      saveState();
      renderCanteenView(container);
    });

    container.querySelectorAll("[data-ctab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.canteenTab = btn.dataset.ctab;
        saveState();
        renderCanteenView(container);
      });
    });

    container.querySelectorAll("[data-qtab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.canteenQueueTab = btn.dataset.qtab;
        saveState();
        renderCanteenView(container);
      });
    });

    container.querySelectorAll("[data-canteen-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [oid, status] = btn.dataset.canteenStatus.split(":");
        const order = state.orders.find((o) => o.id === oid);
        if (!order) return;
        order.status = status;
        order.updatedAt = Date.now();
        if (status === "preparing") state.canteenQueueTab = "preparing";
        if (status === "ready") state.canteenQueueTab = "ready";
        saveState();
        renderAll();
        showToast(
          status === "ready"
            ? `${order.id} marked ready! Runner notified.`
            : `${order.id} updated to ${STATUS_META[status].label}.`,
          "success"
        );
      });
    });

    container.querySelectorAll("[data-canteen-reject]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const order = state.orders.find((o) => o.id === btn.dataset.canteenReject);
        if (!order) return;
        order.status = "rejected";
        order.updatedAt = Date.now();
        if (order.isMine) {
          state.student.walletBalance += order.total;
        }
        saveState();
        renderAll();
        showToast(`${order.id} rejected & refunded to wallet.`, "error");
      });
    });

    container.querySelectorAll("[data-toggle-stock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = getMenuItem(btn.dataset.toggleStock);
        if (!item) return;
        item.inStock = !item.inStock;
        saveState();
        renderCanteenView(container);
        showToast(`${item.name} is now ${item.inStock ? "In Stock" : "Sold Out"}`);
      });
    });

    const addBtn = document.getElementById("openAddItemBtn");
    if (addBtn) addBtn.addEventListener("click", openAddItemModal);
  }

  /* ================= RUNNER DASHBOARD ================= */
  function renderRunnerView(container) {
    const activeDrops = state.orders.filter(
      (o) => o.mode === "delivery" && o.status === "out_for_delivery"
    );
    const availablePickups = state.orders.filter(
      (o) => o.mode === "delivery" && o.status === "ready"
    );
    const completedList = state.orders
      .filter((o) => o.mode === "delivery" && o.status === "delivered")
      .sort((a, b) => b.updatedAt - a.updatedAt);

    const activeHtml = activeDrops.length
      ? activeDrops
          .map(
            (o) => `
              <article class="order-card" style="border-color:var(--brand);border-width:2px;">
                <div class="order-head">
                  <div>
                    <div class="order-id">${esc(o.id)} • Active Delivery</div>
                    <div class="small muted">Student: ${esc(o.studentName)} (${esc(o.regNo)})</div>
                  </div>
                  <span class="status-pill status-out_for_delivery">Earn ₹${state.runner.payoutPerDrop}</span>
                </div>
                <div class="route-box">
                  <span>🍽️ <strong>${esc(o.canteenName)}</strong></span>
                  <span class="muted">→</span>
                  <span>📍 <strong>${esc(o.spotName)}</strong> (${esc(o.roomNote)})</span>
                </div>
                <div class="small muted">${o.items.map((i) => `${i.qty}× ${esc(i.name)}`).join(", ")}</div>
                <div class="tiny" style="margin-top:6px;color:var(--brand-dark);font-weight:700;">
                  Demo Hint: Ask student for OTP <code>${esc(o.otp)}</code>
                </div>
                <div class="otp-verify-row">
                  <input type="text" maxlength="4" placeholder="OTP" id="otpInput-${esc(o.id)}" inputmode="numeric" />
                  <button class="btn btn-success btn-sm" data-complete-drop="${esc(o.id)}" type="button">✓ Verify & Complete</button>
                </div>
              </article>
            `
          )
          .join("")
      : `<div class="card small muted">No active delivery right now. Accept a ready pickup below!</div>`;

    const availHtml = !state.runner.online
      ? `<div class="empty-state"><span class="empty-emoji">😴</span><h3>You are Offline</h3><p>Turn on duty toggle above to receive campus pickup requests.</p></div>`
      : availablePickups.length
      ? availablePickups
          .map((o) => {
            const spot = getSpot(o.spotId);
            return `
              <article class="order-card">
                <div class="order-head">
                  <div>
                    <div class="order-id">${esc(o.id)} • Ready for Pickup</div>
                    <div class="small muted">${timeAgo(o.updatedAt)} • ${o.items.reduce((s, i) => s + i.qty, 0)} item(s)</div>
                  </div>
                  <span class="status-pill status-ready">+₹${state.runner.payoutPerDrop}</span>
                </div>
                <div class="route-box">
                  <span>📦 <strong>${esc(o.canteenName)}</strong></span>
                  <span class="muted">→</span>
                  <span>📍 <strong>${esc(o.spotName)}</strong> (${esc(spot.walkTime)} walk)</span>
                </div>
                <div class="small muted">Drop note: ${esc(o.roomNote || "Main Gate")} • Student: ${esc(o.studentName)}</div>
                <div class="action-row">
                  <button class="btn btn-primary btn-sm" data-accept-pickup="${esc(o.id)}" type="button">🚴 Accept Pickup</button>
                </div>
              </article>
            `;
          })
          .join("")
      : `<div class="empty-state"><span class="empty-emoji">☕</span><h3>No pickups waiting</h3><p>Mark a delivery order "Ready" in the Canteen tab to see it pop up here.</p></div>`;

    container.innerHTML = `
      <div class="panel-header">
        <div>
          <h1>Runner Partner App</h1>
          <p class="muted small" style="margin:2px 0 0;">${esc(state.runner.name)} • ${esc(state.runner.vehicle)}</p>
        </div>
        <button class="switch ${state.runner.online ? "on" : ""}" id="runnerDutyToggle" type="button">
          <span>${state.runner.online ? "Online" : "Offline"}</span>
          <span class="switch-track"></span>
        </button>
      </div>

      <div class="kpi-grid" style="grid-template-columns: repeat(3, 1fr);">
        <div class="kpi-card">
          <div class="kpi-label">Active Drops</div>
          <div class="kpi-value kpi-accent">${activeDrops.length}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Delivered Today</div>
          <div class="kpi-value">${state.runner.completedToday}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Earned Today</div>
          <div class="kpi-value">₹${state.runner.earnedToday}</div>
        </div>
      </div>

      <div class="section-head">
        <h2>My Active Delivery</h2>
      </div>
      ${activeHtml}

      <div class="section-head">
        <h2>Available Pickups (${availablePickups.length})</h2>
      </div>
      ${availHtml}

      ${
        completedList.length
          ? `
            <div class="section-head"><h2>Recent Completed Drops</h2></div>
            <div class="card">
              ${completedList
                .slice(0, 5)
                .map(
                  (o) => `
                    <div class="cart-item">
                      <div>
                        <div class="fw-800 small">${esc(o.id)} • ${esc(o.spotName)}</div>
                        <div class="tiny muted">${esc(o.canteenName)} • ${timeAgo(o.updatedAt)}</div>
                      </div>
                      <span class="small fw-800" style="color:var(--green);">+₹${state.runner.payoutPerDrop}</span>
                    </div>
                  `
                )
                .join("")}
            </div>
          `
          : ""
      }
    `;

    document.getElementById("runnerDutyToggle").addEventListener("click", () => {
      state.runner.online = !state.runner.online;
      saveState();
      renderRunnerView(container);
      showToast(state.runner.online ? "You are now Online for pickups!" : "Duty paused.");
    });

    container.querySelectorAll("[data-accept-pickup]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const order = state.orders.find((o) => o.id === btn.dataset.acceptPickup);
        if (!order) return;
        order.status = "out_for_delivery";
        order.runnerName = state.runner.name;
        order.runnerPhone = state.runner.phone;
        order.updatedAt = Date.now();
        saveState();
        renderAll();
        showToast(`Picked up ${order.id}! Head to ${order.spotName}.`, "success");
      });
    });

    container.querySelectorAll("[data-complete-drop]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const oid = btn.dataset.completeDrop;
        const order = state.orders.find((o) => o.id === oid);
        if (!order) return;
        const input = document.getElementById(`otpInput-${oid}`);
        const entered = input ? input.value.trim() : "";
        if (entered !== order.otp) {
          showToast(`Wrong OTP! Enter ${order.otp} to verify handover.`, "error");
          if (input) input.focus();
          return;
        }
        order.status = "delivered";
        order.updatedAt = Date.now();
        state.runner.completedToday += 1;
        state.runner.earnedToday += state.runner.payoutPerDrop;
        saveState();
        renderAll();
        showToast(`Delivered ${order.id}! +₹${state.runner.payoutPerDrop} credited.`, "success");
      });
    });
  }

  /* ================= MODALS ================= */
  function openCartModal() {
    renderCartDrawer();
    document.getElementById("cartModal").hidden = false;
  }

  function renderCartDrawer() {
    const body = document.getElementById("cartDrawerBody");
    const footer = document.getElementById("cartDrawerFooter");
    const sub = document.getElementById("cartCanteenSubtitle");
    const totals = getCartTotals();

    if (totals.count === 0) {
      sub.textContent = "Your tray is empty";
      body.innerHTML = `
        <div class="empty-state">
          <span class="empty-emoji">🛒</span>
          <h3>No items in your tray</h3>
          <p>Add hot dosa, biryani, Maggi or chai to get started!</p>
          <button class="btn btn-primary btn-sm" data-close="cartModal" type="button">Explore Menu</button>
        </div>
      `;
      footer.innerHTML = "";
      body.querySelector("[data-close]").addEventListener("click", () => closeModal("cartModal"));
      return;
    }

    const canteen = getCanteen(state.cart.canteenId);
    const spot = getSpot(state.student.selectedSpotId);
    sub.textContent = `${canteen.name} • ~${canteen.prepRange}`;

    body.innerHTML = `
      <div class="segmented">
        <button class="${state.cart.mode === "delivery" ? "active" : ""}" data-mode="delivery" type="button">🚴 Campus Drop (₹${totals.subtotal >= 120 ? "0" : "10"})</button>
        <button class="${state.cart.mode === "pickup" ? "active" : ""}" data-mode="pickup" type="button">🏃 Express Pickup (Free)</button>
      </div>

      ${
        state.cart.mode === "delivery"
          ? `
            <div class="card" style="padding:12px 14px;display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
              <div>
                <div class="tiny fw-800" style="color:var(--brand);text-transform:uppercase;">Deliver to</div>
                <div class="small fw-800">${esc(spot.name)}</div>
                <div class="tiny muted">${esc(state.student.roomNote || spot.defaultNote)}</div>
              </div>
              <button class="btn btn-outline btn-sm" id="changeSpotInCartBtn" type="button">Change</button>
            </div>
          `
          : `
            <div class="card" style="padding:12px 14px;margin-bottom:12px;background:var(--green-soft);border-color:#bbf7d0;">
              <div class="small fw-800" style="color:var(--green);">Skip the queue! Pick up at ${esc(canteen.name)}</div>
              <div class="tiny muted">${esc(canteen.location)} • Ready in ${esc(canteen.prepRange)}</div>
            </div>
          `
      }

      <div class="card" style="padding:8px 14px;margin-bottom:12px;">
        ${totals.entries
          .map(
            ({ item, qty }) => `
              <div class="cart-item">
                <div class="cart-item-info">
                  <span class="cart-item-emoji">${item.emoji || "🍽️"}</span>
                  <div>
                    <div class="small fw-800">${esc(item.name)}</div>
                    <div class="tiny muted">₹${item.price} each</div>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:10px;">
                  <div class="qty-stepper" style="height:28px;">
                    <button type="button" style="width:26px;height:28px;" data-cart-dec="${esc(item.id)}">−</button>
                    <span style="min-width:20px;font-size:0.8rem;">${qty}</span>
                    <button type="button" style="width:26px;height:28px;" data-cart-inc="${esc(item.id)}">+</button>
                  </div>
                  <span class="small fw-800" style="min-width:38px;text-align:right;">₹${item.price * qty}</span>
                </div>
              </div>
            `
          )
          .join("")}
      </div>

      <div class="card" style="padding:12px 14px;margin-bottom:12px;">
        <div class="tiny fw-800 muted" style="text-transform:uppercase;">Apply Coupon</div>
        <div class="promo-row">
          <input type="text" id="promoInput" placeholder="HOSTEL20 / FIRSTBITE" value="${esc(state.cart.promoCode)}" style="text-transform:uppercase;" />
          <button class="btn btn-dark btn-sm" id="applyPromoBtn" type="button">Apply</button>
        </div>
        ${
          totals.appliedPromo
            ? `<div class="tiny" style="color:var(--green);font-weight:700;margin-top:6px;">✓ ${esc(totals.appliedPromo.code)} applied! ${esc(totals.appliedPromo.desc)}</div>`
            : totals.promoError
            ? `<div class="tiny" style="color:var(--red);font-weight:700;margin-top:6px;">${esc(totals.promoError)}</div>`
            : `<div class="tiny muted" style="margin-top:6px;">Try: <strong>HOSTEL20</strong>, <strong>FIRSTBITE</strong>, <strong>CAMPUSFREE</strong></div>`
        }
      </div>

      <div class="card" style="padding:12px 14px;margin-bottom:12px;">
        <label class="field">
          <span>Cooking / Delivery Note (optional)</span>
          <input type="text" id="cookingNoteInput" placeholder="e.g. Less spicy, extra chutney, call at gate" value="${esc(state.cart.cookingNote)}" />
        </label>
      </div>

      <div class="card" style="padding:12px 14px;margin-bottom:12px;">
        <div class="tiny fw-800 muted" style="text-transform:uppercase;">Payment Method</div>
        <div class="pay-grid">
          <button class="pay-opt ${state.cart.paymentMethod === "UPI" ? "active" : ""}" data-pay="UPI" type="button">
            <span>📱</span><span>UPI</span>
          </button>
          <button class="pay-opt ${state.cart.paymentMethod === "Campus Wallet" ? "active" : ""}" data-pay="Campus Wallet" type="button">
            <span>💳</span><span>Wallet (₹${state.student.walletBalance})</span>
          </button>
          <button class="pay-opt ${state.cart.paymentMethod === "Cash" ? "active" : ""}" data-pay="Cash" type="button">
            <span>💵</span><span>COD</span>
          </button>
        </div>
      </div>

      <div class="card" style="padding:14px;">
        <div class="bill-line"><span>Item Total</span><span>₹${totals.subtotal}</span></div>
        <div class="bill-line">
          <span>${state.cart.mode === "pickup" ? "Express Pickup Fee" : "Campus Delivery Fee"}</span>
          <span>${totals.deliveryFee === 0 ? `<strong style="color:var(--green)">FREE</strong>` : `₹${totals.deliveryFee}`}</span>
        </div>
        ${totals.discount > 0 ? `<div class="bill-line discount"><span>Promo Discount (${esc(totals.appliedPromo.code)})</span><span>−₹${totals.discount}</span></div>` : ""}
        <div class="bill-line total"><span>To Pay</span><span>₹${totals.total}</span></div>
      </div>
    `;

    footer.innerHTML = `
      <button class="btn btn-primary btn-block" id="placeOrderBtn" type="button">
        Place Order • ₹${totals.total}
      </button>
    `;

    body.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.cart.mode = btn.dataset.mode;
        saveState();
        renderCartDrawer();
      });
    });

    const changeSpotBtn = document.getElementById("changeSpotInCartBtn");
    if (changeSpotBtn) changeSpotBtn.addEventListener("click", openSpotModal);

    body.querySelectorAll("[data-cart-inc]").forEach((btn) => {
      btn.addEventListener("click", () => updateCartQty(btn.dataset.cartInc, 1));
    });
    body.querySelectorAll("[data-cart-dec]").forEach((btn) => {
      btn.addEventListener("click", () => updateCartQty(btn.dataset.cartDec, -1));
    });

    document.getElementById("applyPromoBtn").addEventListener("click", () => {
      state.cart.promoCode = document.getElementById("promoInput").value.trim().toUpperCase();
      saveState();
      renderCartDrawer();
    });

    document.getElementById("cookingNoteInput").addEventListener("input", (e) => {
      state.cart.cookingNote = e.target.value;
      saveState();
    });

    body.querySelectorAll("[data-pay]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.cart.paymentMethod = btn.dataset.pay;
        saveState();
        renderCartDrawer();
      });
    });

    document.getElementById("placeOrderBtn").addEventListener("click", placeOrder);
  }

  function placeOrder() {
    const totals = getCartTotals();
    if (totals.count === 0) return;

    if (state.cart.paymentMethod === "Campus Wallet" && state.student.walletBalance < totals.total) {
      showToast("Insufficient wallet balance! Choose UPI/COD or top up.", "error");
      return;
    }

    if (state.cart.paymentMethod === "Campus Wallet") {
      state.student.walletBalance -= totals.total;
    }

    const canteen = getCanteen(state.cart.canteenId);
    const spot = getSpot(state.student.selectedSpotId);
    const otp = String(Math.floor(1000 + Math.random() * 9000));
    const orderId = `CB-${state.nextOrderNum++}`;

    const newOrder = {
      id: orderId,
      canteenId: canteen.id,
      canteenName: canteen.name,
      studentName: state.student.name,
      regNo: state.student.regNo,
      items: totals.entries.map(({ item, qty }) => ({
        id: item.id,
        name: item.name,
        price: item.price,
        qty,
        emoji: item.emoji,
      })),
      mode: state.cart.mode,
      spotId: spot.id,
      spotName: state.cart.mode === "pickup" ? "Express Counter Pickup" : spot.name,
      roomNote: state.cart.mode === "pickup" ? canteen.location : state.student.roomNote || spot.defaultNote,
      cookingNote: state.cart.cookingNote.trim(),
      paymentMethod: state.cart.paymentMethod,
      subtotal: totals.subtotal,
      deliveryFee: totals.deliveryFee,
      discount: totals.discount,
      promoCode: totals.appliedPromo ? totals.appliedPromo.code : null,
      total: totals.total,
      status: "placed",
      otp,
      runnerName: null,
      runnerPhone: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isMine: true,
    };

    state.orders.unshift(newOrder);
    state.cart = {
      canteenId: null,
      items: {},
      mode: "delivery",
      promoCode: "",
      paymentMethod: state.cart.paymentMethod,
      cookingNote: "",
    };
    state.studentTab = "orders";
    state.canteenQueueTab = "new";
    saveState();
    closeModal("cartModal");
    renderAll();
    showToast(`Order ${orderId} placed! OTP: ${otp}`, "success");
  }

  function openSpotModal() {
    const body = document.getElementById("spotModalBody");
    body.innerHTML = `
      <label class="field" style="margin-bottom:14px;">
        <span>Room / Floor / Landmark</span>
        <input type="text" id="spotRoomInput" value="${esc(state.student.roomNote)}" placeholder="e.g. Room 204, 2nd Floor" />
      </label>
      <div>
        ${CAMPUS_SPOTS.map(
          (s) => `
            <button class="spot-option ${state.student.selectedSpotId === s.id ? "active" : ""}" data-pick-spot="${esc(s.id)}" type="button">
              <div>
                <div class="fw-800 small">${esc(s.name)}</div>
                <div class="tiny muted">${esc(s.zone)} • Default: ${esc(s.defaultNote)}</div>
              </div>
              <span class="tiny fw-800" style="color:var(--brand);">~${esc(s.walkTime)}</span>
            </button>
          `
        ).join("")}
      </div>
    `;

    body.querySelectorAll("[data-pick-spot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const roomVal = document.getElementById("spotRoomInput").value.trim();
        const sid = btn.dataset.pickSpot;
        state.student.selectedSpotId = sid;
        if (roomVal) {
          state.student.roomNote = roomVal;
        } else {
          state.student.roomNote = getSpot(sid).defaultNote;
        }
        saveState();
        closeModal("spotModal");
        renderAll();
        if (!document.getElementById("cartModal").hidden) {
          renderCartDrawer();
        }
        showToast(`Drop spot set to ${getSpot(sid).name}`);
      });
    });

    document.getElementById("spotModal").hidden = false;
  }

  function openAddItemModal() {
    const select = document.getElementById("addItemCanteenSelect");
    select.innerHTML = CANTEENS.map(
      (c) =>
        `<option value="${esc(c.id)}" ${state.canteenFilter === c.id ? "selected" : ""}>${esc(c.name)}</option>`
    ).join("");
    document.getElementById("addItemModal").hidden = false;
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  }

  /* ================= RENDER ROOT ================= */
  function renderAll() {
    updateChrome();
    const main = document.getElementById("mainContent");
    if (state.role === "student") {
      renderStudentView(main);
    } else if (state.role === "canteen") {
      renderCanteenView(main);
    } else {
      renderRunnerView(main);
    }
  }

  /* ================= GLOBAL LISTENERS ================= */
  function init() {
    document.getElementById("brandHome").addEventListener("click", () => {
      state.role = "student";
      state.studentTab = "explore";
      saveState();
      renderAll();
    });

    document.querySelectorAll(".role-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.role = btn.dataset.role;
        saveState();
        renderAll();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    document.querySelectorAll(".bnav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.tab;
        if (tab === "cart") {
          openCartModal();
          return;
        }
        state.studentTab = tab;
        saveState();
        renderAll();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    document.getElementById("openCartBtn").addEventListener("click", openCartModal);

    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.close));
    });

    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.hidden = true;
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        ["cartModal", "spotModal", "addItemModal"].forEach(closeModal);
      }
    });

    document.getElementById("addItemForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const newItem = {
        id: `m-${Date.now()}`,
        canteenId: String(fd.get("canteenId")),
        name: String(fd.get("name") || "").trim(),
        desc: String(fd.get("desc") || "").trim(),
        category: String(fd.get("category")),
        price: Number(fd.get("price")) || 50,
        prepTime: Number(fd.get("prepTime")) || 10,
        veg: String(fd.get("veg")) === "true",
        bestseller: false,
        rating: 4.5,
        emoji: String(fd.get("emoji") || "🍽️").trim() || "🍽️",
        tint: "#FFF1E6",
        inStock: true,
      };
      state.menu.unshift(newItem);
      saveState();
      e.target.reset();
      closeModal("addItemModal");
      renderAll();
      showToast(`${newItem.name} added to menu!`, "success");
    });

    renderAll();
  }

  init();
})();
