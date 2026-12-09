// Mes cartes Pokémon : prix par site de vente.
// Tout tourne dans le navigateur : les cartes sont gardées dans le navigateur (export/import possible),
// les prix viennent de l'API publique TCGdex (Cardmarket en EUR, TCGplayer en USD).

const API = "https://api.tcgdex.net/v2";
const STORE_KEY = "mes-cartes-pokemon-v1";
const MAX_AGE_MS = 24 * 3600 * 1000; // prix rafraîchis s'ils ont plus de 24 h

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = (n) => (n == null || isNaN(n) ? "—" : n.toLocaleString("fr-FR", { style: "currency", currency: "EUR" }));
const usd = (n) => (n == null || isNaN(n) ? "—" : n.toLocaleString("fr-FR", { style: "currency", currency: "USD" }));
const num = (v) => (typeof v === "number" && v > 0 ? v : null);

let cards = load();

function load() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { return []; }
}
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(cards)); }

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// ---------- Recherche ----------
$("#search-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#q-name").value.trim();
  const numero = $("#q-num").value.trim();
  const status = $("#search-status");
  const box = $("#results");
  box.innerHTML = "";
  status.textContent = "Recherche…";
  try {
    const params = new URLSearchParams({ name });
    if (numero) params.set("localId", numero);
    // On écarte les cartes de Pokémon TCG Pocket (jeu mobile, pas de cartes physiques).
    const physical = (l) => l.filter((c) => !/^(A\d|P-A)/.test(c.id) && !String(c.image || "").includes("/tcgp/"));
    let list = physical(await getJSON(`${API}/fr/cards?${params}`));
    if (!list.length) list = physical(await getJSON(`${API}/en/cards?${params}`)).map((c) => ({ ...c, _lang: "en" }));
    if (!list.length) { status.textContent = "Aucune carte trouvée. Vérifie l'orthographe."; return; }
    status.textContent = `${list.length} carte(s) trouvée(s). Clique sur la bonne.` + (list.length > 60 ? " Seules les 60 premières sont affichées : ajoute le numéro pour affiner." : "");
    for (const c of list.slice(0, 60)) {
      const el = document.createElement("div");
      el.className = "result";
      const img = c.image ? `<img loading="lazy" src="${esc(c.image + "/low.webp")}" alt="${esc(c.name)}">` : `<div class="noimg">Pas d'image</div>`;
      el.innerHTML = `${img}<div>${esc(c.name)}</div><div class="note">${esc(c.id)}</div>`;
      el.addEventListener("click", () => openAdd(c));
      box.appendChild(el);
    }
  } catch (err) {
    status.textContent = "Erreur de connexion à TCGdex : " + err.message;
  }
});

function openAdd(brief) {
  const dlg = $("#add-dialog-tpl").content.firstElementChild.cloneNode(true);
  document.body.appendChild(dlg);
  $(".add-img", dlg).src = brief.image ? `${brief.image}/low.webp` : "";
  $(".add-title", dlg).textContent = `${brief.name} (${brief.id})`;
  dlg.addEventListener("close", async () => {
    if (dlg.returnValue === "ok") {
      const f = $("form", dlg);
      const card = {
        uid: crypto.randomUUID(),
        id: brief.id,
        apiLang: brief._lang || "fr",
        name: brief.name,
        image: brief.image || "",
        qty: Math.max(1, parseInt(f.qty.value, 10) || 1),
        variant: f.variant.value,
        lang: f.lang.value,
        cond: f.cond.value,
        added: Date.now(),
      };
      cards.unshift(card);
      save();
      render();
      await refresh(card, true);
    }
    dlg.remove();
  });
  dlg.showModal();
}

// ---------- Prix ----------
async function refresh(card, force = false) {
  if (!force && card.fetched && Date.now() - card.fetched < MAX_AGE_MS) return;
  try {
    const full = await getJSON(`${API}/${card.apiLang}/cards/${encodeURIComponent(card.id)}`);
    card.setName = full.set?.name || card.setName;
    card.localId = full.localId;
    card.rarity = full.rarity;
    card.pricing = full.pricing || null;
    // Les prix sont communs à toutes les langues ; si la version FR n'en a pas, on tente l'anglaise.
    if (!card.pricing && card.apiLang !== "en") {
      const en = await getJSON(`${API}/en/cards/${encodeURIComponent(card.id)}`).catch(() => null);
      card.pricing = en?.pricing || null;
    }
    card.fetched = Date.now();
    card.error = null;
  } catch (err) {
    card.error = err.message;
  }
  save();
  render();
}

function cardmarketRow(cm, variant) {
  if (!cm) return null;
  const sfx = variant === "reverse" && (cm["avg-holo"] || cm["low-holo"]) ? "-holo" : "";
  const g = (k) => num(cm[k + sfx]);
  const recent = [g("avg1"), g("avg7"), g("avg30"), g("avg")].filter((x) => x != null);
  return {
    site: "Cardmarket",
    money: eur,
    avg: g("avg"),
    low: g("low"),
    high: recent.length ? Math.max(...recent) : null,
    extra: `Tendance ${eur(g("trend"))}`,
    updated: cm.updated,
    eurAvg: g("avg") ?? g("trend"),
  };
}

function tcgplayerRow(tp, variant) {
  if (!tp) return null;
  const keys = {
    normal: ["normal", "unlimited", "holofoil", "holo"],
    reverse: ["reverse", "reverse-holofoil", "reverseHolofoil", "normal"],
    holo: ["holo", "holofoil", "normal"],
  }[variant] || ["normal"];
  let v = null;
  for (const k of keys) if (tp[k] && typeof tp[k] === "object") { v = tp[k]; break; }
  if (!v) v = Object.values(tp).find((x) => x && typeof x === "object");
  if (!v) return null;
  return {
    site: "TCGplayer (USA)",
    money: usd,
    avg: num(v.marketPrice) ?? num(v.midPrice),
    low: num(v.lowPrice),
    high: num(v.highPrice),
    extra: `Médiane ${usd(num(v.midPrice))}`,
    updated: tp.updated,
  };
}

function searchLinks(card) {
  const q = encodeURIComponent(`${card.name} ${card.localId || ""} ${card.setName || ""}`.trim());
  const qShort = encodeURIComponent(`${card.name} ${card.localId || ""}`.trim());
  return [
    ["eBay (ventes terminées)", `https://www.ebay.fr/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1`],
    ["Cardmarket", `https://www.cardmarket.com/fr/Pokemon/Products/Search?searchString=${encodeURIComponent(card.name)}`],
    ["Vinted", `https://www.vinted.fr/catalog?search_text=${qShort}`],
    ["Leboncoin", `https://www.leboncoin.fr/recherche?text=${qShort}`],
  ];
}

// ---------- Affichage ----------
const VARIANTS = { normal: "Normale", reverse: "Reverse", holo: "Holo" };
const LANGS = { fr: "Français", en: "Anglais", jp: "Japonais", autre: "Autre" };

function render() {
  $("#count").textContent = cards.length ? `(${cards.reduce((s, c) => s + c.qty, 0)} cartes)` : "";
  const box = $("#collection");
  if (!cards.length) { box.innerHTML = `<p class="status">Aucune carte pour l'instant. Cherche une carte ci-dessus pour l'ajouter.</p>`; $("#totals").innerHTML = ""; return; }

  let totCm = 0, totLow = 0;
  box.innerHTML = "";
  for (const card of cards) {
    const rows = [cardmarketRow(card.pricing?.cardmarket, card.variant), tcgplayerRow(card.pricing?.tcgplayer, card.variant)].filter(Boolean);
    const cm = rows.find((r) => r.site === "Cardmarket");
    if (cm?.eurAvg) totCm += cm.eurAvg * card.qty;
    if (cm?.low) totLow += cm.low * card.qty;

    const el = document.createElement("article");
    el.className = "card";
    const table = rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Site</th><th>Moyenne</th><th>Plus bas</th><th>Plus haut</th><th>Autre</th><th>Relevé</th></tr></thead><tbody>${rows
          .map((r) => `<tr><td>${esc(r.site)}</td><td><b>${r.money(r.avg)}</b></td><td class="low">${r.money(r.low)}</td><td class="high">${r.money(r.high)}</td><td>${esc(r.extra)}</td><td>${r.updated ? new Date(r.updated).toLocaleDateString("fr-FR") : "—"}</td></tr>`)
          .join("")}</tbody></table></div>`
      : `<p class="status">${card.error ? "Erreur : " + esc(card.error) : card.fetched ? "Aucun prix publié pour cette carte." : "Chargement des prix…"}</p>`;

    el.innerHTML = `
      ${card.image ? `<img src="${esc(card.image + "/low.webp")}" alt="${esc(card.name)}">` : `<div class="noimg">Pas d'image</div>`}
      <div>
        <h3>${esc(card.name)} ${card.localId ? "n° " + esc(card.localId) : ""}</h3>
        <div class="meta">${esc(card.setName || card.id)} · ${esc(VARIANTS[card.variant])} · ${esc(LANGS[card.lang])} · ${esc(card.cond)} · ×${card.qty}${card.rarity ? " · " + esc(card.rarity) : ""}</div>
        ${table}
        <div class="links">Chercher aussi : ${searchLinks(card).map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join("")}</div>
        <div class="card-actions">
          <button class="ghost" data-act="qty">Quantité</button>
          <button class="ghost" data-act="refresh">Actualiser</button>
          <button class="ghost" data-act="del">Retirer</button>
        </div>
      </div>`;
    el.querySelector('[data-act="del"]').onclick = () => { if (confirm(`Retirer ${card.name} ?`)) { cards = cards.filter((c) => c.uid !== card.uid); save(); render(); } };
    el.querySelector('[data-act="refresh"]').onclick = () => refresh(card, true);
    el.querySelector('[data-act="qty"]').onclick = () => { const q = parseInt(prompt("Quantité", card.qty), 10); if (q > 0) { card.qty = q; save(); render(); } };
    box.appendChild(el);
  }
  $("#totals").innerHTML = `
    <div class="total">Valeur moyenne (Cardmarket)<b>${eur(totCm)}</b></div>
    <div class="total">Valeur au plus bas (Cardmarket)<b>${eur(totLow)}</b></div>`;
}

// ---------- Actions globales ----------
$("#refresh-all").addEventListener("click", async (e) => {
  e.target.disabled = true;
  for (const c of cards) await refresh(c, true);
  e.target.disabled = false;
});

$("#export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(cards, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `mes-cartes-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
});

$("#import").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data)) throw new Error("format inattendu");
    cards = data; save(); render();
  } catch (err) { alert("Fichier invalide : " + err.message); }
});

// Au chargement : affiche, puis rafraîchit les prix de plus de 24 h.
render();
(async () => { for (const c of cards) await refresh(c); })();
// Mes cartes Pokémon : prix par site de vente.
// Tout tourne dans le navigateur : les cartes sont gardées dans le navigateur (export/import possible),
// les prix viennent de l'API publique TCGdex (Cardmarket en EUR, TCGplayer en USD).

const API = "https://api.tcgdex.net/v2";
const STORE_KEY = "mes-cartes-pokemon-v1";
const MAX_AGE_MS = 24 * 3600 * 1000; // prix rafraîchis s'ils ont plus de 24 h

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = (n) => (n == null || isNaN(n) ? "—" : n.toLocaleString("fr-FR", { style: "currency", currency: "EUR" }));
const usd = (n) => (n == null || isNaN(n) ? "—" : n.toLocaleString("fr-FR", { style: "currency", currency: "USD" }));
const num = (v) => (typeof v === "number" && v > 0 ? v : null);

let cards = load();

function load() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { return []; }
}
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(cards)); }

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// ---------- Recherche ----------
$("#search-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#q-name").value.trim();
  const numero = $("#q-num").value.trim();
  const status = $("#search-status");
  const box = $("#results");
  box.innerHTML = "";
  status.textContent = "Recherche…";
  try {
    const params = new URLSearchParams({ name });
    if (numero) params.set("localId", numero);
    let list = await getJSON(`${API}/fr/cards?${params}`);
    if (!list.length) list = await getJSON(`${API}/en/cards?${params}`).then((l) => l.map((c) => ({ ...c, _lang: "en" })));
    if (!list.length) { status.textContent = "Aucune carte trouvée. Vérifie l'orthographe."; return; }
    status.textContent = `${list.length} carte(s) trouvée(s). Clique sur la bonne.` + (list.length > 60 ? " Seules les 60 premières sont affichées : ajoute le numéro pour affiner." : "");
    for (const c of list.slice(0, 60)) {
      const el = document.createElement("div");
      el.className = "result";
      const img = c.image ? `${c.image}/low.webp` : "";
      el.innerHTML = `<img loading="lazy" src="${esc(img)}" alt="${esc(c.name)}"><div>${esc(c.name)}</div><div class="note">${esc(c.id)}</div>`;
      el.addEventListener("click", () => openAdd(c));
      box.appendChild(el);
    }
  } catch (err) {
    status.textContent = "Erreur de connexion à TCGdex : " + err.message;
  }
});

function openAdd(brief) {
  const dlg = $("#add-dialog-tpl").content.firstElementChild.cloneNode(true);
  document.body.appendChild(dlg);
  $(".add-img", dlg).src = brief.image ? `${brief.image}/low.webp` : "";
  $(".add-title", dlg).textContent = `${brief.name} (${brief.id})`;
  dlg.addEventListener("close", async () => {
    if (dlg.returnValue === "ok") {
      const f = $("form", dlg);
      const card = {
        uid: crypto.randomUUID(),
        id: brief.id,
        apiLang: brief._lang || "fr",
        name: brief.name,
        image: brief.image || "",
        qty: Math.max(1, parseInt(f.qty.value, 10) || 1),
        variant: f.variant.value,
        lang: f.lang.value,
        cond: f.cond.value,
        added: Date.now(),
      };
      cards.unshift(card);
      save();
      render();
      await refresh(card, true);
    }
    dlg.remove();
  });
  dlg.showModal();
}

// ---------- Prix ----------
async function refresh(card, force = false) {
  if (!force && card.fetched && Date.now() - card.fetched < MAX_AGE_MS) return;
  try {
    const full = await getJSON(`${API}/${card.apiLang}/cards/${encodeURIComponent(card.id)}`);
    card.setName = full.set?.name || card.setName;
    card.localId = full.localId;
    card.rarity = full.rarity;
    card.pricing = full.pricing || null;
    // Les prix sont communs à toutes les langues ; si la version FR n'en a pas, on tente l'anglaise.
    if (!card.pricing && card.apiLang !== "en") {
      const en = await getJSON(`${API}/en/cards/${encodeURIComponent(card.id)}`).catch(() => null);
      card.pricing = en?.pricing || null;
    }
    card.fetched = Date.now();
    card.error = null;
  } catch (err) {
    card.error = err.message;
  }
  save();
  render();
}

function cardmarketRow(cm, variant) {
  if (!cm) return null;
  const sfx = variant === "reverse" && (cm["avg-holo"] || cm["low-holo"]) ? "-holo" : "";
  const g = (k) => num(cm[k + sfx]);
  const recent = [g("avg1"), g("avg7"), g("avg30"), g("avg")].filter((x) => x != null);
  return {
    site: "Cardmarket",
    money: eur,
    avg: g("avg"),
    low: g("low"),
    high: recent.length ? Math.max(...recent) : null,
    extra: `Tendance ${eur(g("trend"))}`,
    updated: cm.updated,
    eurAvg: g("avg") ?? g("trend"),
  };
}

function tcgplayerRow(tp, variant) {
  if (!tp) return null;
  const keys = {
    normal: ["normal", "unlimited", "holofoil", "holo"],
    reverse: ["reverse", "reverse-holofoil", "reverseHolofoil", "normal"],
    holo: ["holo", "holofoil", "normal"],
  }[variant] || ["normal"];
  let v = null;
  for (const k of keys) if (tp[k] && typeof tp[k] === "object") { v = tp[k]; break; }
  if (!v) v = Object.values(tp).find((x) => x && typeof x === "object");
  if (!v) return null;
  return {
    site: "TCGplayer (USA)",
    money: usd,
    avg: num(v.marketPrice) ?? num(v.midPrice),
    low: num(v.lowPrice),
    high: num(v.highPrice),
    extra: `Médiane ${usd(num(v.midPrice))}`,
    updated: tp.updated,
  };
}

function searchLinks(card) {
  const q = encodeURIComponent(`${card.name} ${card.localId || ""} ${card.setName || ""}`.trim());
  const qShort = encodeURIComponent(`${card.name} ${card.localId || ""}`.trim());
  return [
    ["eBay (ventes terminées)", `https://www.ebay.fr/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1`],
    ["Cardmarket", `https://www.cardmarket.com/fr/Pokemon/Products/Search?searchString=${encodeURIComponent(card.name)}`],
    ["Vinted", `https://www.vinted.fr/catalog?search_text=${qShort}`],
    ["Leboncoin", `https://www.leboncoin.fr/recherche?text=${qShort}`],
  ];
}

// ---------- Affichage ----------
const VARIANTS = { normal: "Normale", reverse: "Reverse", holo: "Holo" };
const LANGS = { fr: "Français", en: "Anglais", jp: "Japonais", autre: "Autre" };

function render() {
  $("#count").textContent = cards.length ? `(${cards.reduce((s, c) => s + c.qty, 0)} cartes)` : "";
  const box = $("#collection");
  if (!cards.length) { box.innerHTML = `<p class="status">Aucune carte pour l'instant. Cherche une carte ci-dessus pour l'ajouter.</p>`; $("#totals").innerHTML = ""; return; }

  let totCm = 0, totLow = 0;
  box.innerHTML = "";
  for (const card of cards) {
    const rows = [cardmarketRow(card.pricing?.cardmarket, card.variant), tcgplayerRow(card.pricing?.tcgplayer, card.variant)].filter(Boolean);
    const cm = rows.find((r) => r.site === "Cardmarket");
    if (cm?.eurAvg) totCm += cm.eurAvg * card.qty;
    if (cm?.low) totLow += cm.low * card.qty;

    const el = document.createElement("article");
    el.className = "card";
    const table = rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Site</th><th>Moyenne</th><th>Plus bas</th><th>Plus haut</th><th>Autre</th><th>Relevé</th></tr></thead><tbody>${rows
          .map((r) => `<tr><td>${esc(r.site)}</td><td><b>${r.money(r.avg)}</b></td><td class="low">${r.money(r.low)}</td><td class="high">${r.money(r.high)}</td><td>${esc(r.extra)}</td><td>${r.updated ? new Date(r.updated).toLocaleDateString("fr-FR") : "—"}</td></tr>`)
          .join("")}</tbody></table></div>`
      : `<p class="status">${card.error ? "Erreur : " + esc(card.error) : card.fetched ? "Aucun prix publié pour cette carte." : "Chargement des prix…"}</p>`;

    el.innerHTML = `
      <img src="${esc(card.image ? card.image + "/low.webp" : "")}" alt="${esc(card.name)}">
      <div>
        <h3>${esc(card.name)} ${card.localId ? "n° " + esc(card.localId) : ""}</h3>
        <div class="meta">${esc(card.setName || card.id)} · ${esc(VARIANTS[card.variant])} · ${esc(LANGS[card.lang])} · ${esc(card.cond)} · ×${card.qty}${card.rarity ? " · " + esc(card.rarity) : ""}</div>
        ${table}
        <div class="links">Chercher aussi : ${searchLinks(card).map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join("")}</div>
        <div class="card-actions">
          <button class="ghost" data-act="qty">Quantité</button>
          <button class="ghost" data-act="refresh">Actualiser</button>
          <button class="ghost" data-act="del">Retirer</button>
        </div>
      </div>`;
    el.querySelector('[data-act="del"]').onclick = () => { if (confirm(`Retirer ${card.name} ?`)) { cards = cards.filter((c) => c.uid !== card.uid); save(); render(); } };
    el.querySelector('[data-act="refresh"]').onclick = () => refresh(card, true);
    el.querySelector('[data-act="qty"]').onclick = () => { const q = parseInt(prompt("Quantité", card.qty), 10); if (q > 0) { card.qty = q; save(); render(); } };
    box.appendChild(el);
  }
  $("#totals").innerHTML = `
    <div class="total">Valeur moyenne (Cardmarket)<b>${eur(totCm)}</b></div>
    <div class="total">Valeur au plus bas (Cardmarket)<b>${eur(totLow)}</b></div>`;
}

// ---------- Actions globales ----------
$("#refresh-all").addEventListener("click", async (e) => {
  e.target.disabled = true;
  for (const c of cards) await refresh(c, true);
  e.target.disabled = false;
});

$("#export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(cards, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `mes-cartes-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
});

$("#import").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data)) throw new Error("format inattendu");
    cards = data; save(); render();
  } catch (err) { alert("Fichier invalide : " + err.message); }
});

// Au chargement : affiche, puis rafraîchit les prix de plus de 24 h.
render();
(async () => { for (const c of cards) await refresh(c); })();
