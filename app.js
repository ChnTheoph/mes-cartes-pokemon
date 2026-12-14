// Mes cartes Pokémon : prix par site de vente.
// Tout tourne dans le navigateur : les cartes sont gardées dans le navigateur (export/import possible),
// les prix viennent de l'API publique TCGdex (Cardmarket en EUR, TCGplayer en USD).

const API = "https://api.tcgdex.net/v2";
const STORE_KEY = "mes-cartes-pokemon-v1";
const MAX_AGE_MS = 48 * 3600 * 1000; // prix remis à jour tous les deux jours
const HIST_KEY = "mes-cartes-pokemon-historique-v1";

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

// Ouvre la fenêtre d'ajout (brief = résultat de recherche) ou de modification (existing = carte de la collection).
function openAdd(brief, existing = null) {
  const dlg = $("#add-dialog-tpl").content.firstElementChild.cloneNode(true);
  document.body.appendChild(dlg);
  $(".add-img", dlg).src = brief.image ? `${brief.image}/low.webp` : "";
  $(".add-title", dlg).textContent = `${brief.name} (${brief.id})`;
  const f = $("form", dlg);
  const syncGrade = () => dlg.querySelectorAll(".graded-only").forEach((el) => (el.hidden = f.grader.value === ""));
  f.grader.addEventListener("change", syncGrade);
  if (existing) {
    for (const k of ["qty", "variant", "lang", "cond", "grader", "grade"]) if (existing[k] != null) f[k].value = existing[k];
    if (existing.manualPrice) f.manualPrice.value = existing.manualPrice;
    $('button[value="ok"]', dlg).textContent = "Enregistrer";
  }
  syncGrade();
  const gradeFields = () => ({
    grader: f.grader.value,
    grade: f.grader.value ? f.grade.value.trim() : "",
    manualPrice: f.grader.value ? parseFloat(String(f.manualPrice.value).replace(",", ".")) || null : null,
  });
  dlg.addEventListener("close", async () => {
    if (dlg.returnValue === "ok" && existing) {
      Object.assign(existing, { qty: Math.max(1, parseInt(f.qty.value, 10) || 1), variant: f.variant.value, lang: f.lang.value, cond: f.cond.value, ...gradeFields() });
      save(); render(); snapshot();
    } else if (dlg.returnValue === "ok") {
      const card = {
        ...gradeFields(),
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
      snapshot();
    }
    dlg.remove();
  });
  dlg.showModal();
}

// ---------- Prix ----------
// Types Pokémon : l'API anglaise renvoie les noms anglais, on les traduit.
const TYPES_FR = { Grass: "Plante", Fire: "Feu", Water: "Eau", Lightning: "Électrique", Psychic: "Psy", Fighting: "Combat", Darkness: "Obscurité", Metal: "Métal", Fairy: "Fée", Dragon: "Dragon", Colorless: "Incolore" };
const CAT_FR = { Trainer: "Dresseur", Energy: "Énergie", "Pokemon": "Pokémon" };
function typesOf(full) {
  if (full.types?.length) return full.types.map((t) => TYPES_FR[t] || t);
  const cat = full.category || "";
  return [CAT_FR[cat] || cat || "Autre"];
}
const typeLabel = (c) => (c.types?.length ? c.types.join(" / ") : null);

async function refresh(card, force = false) {
  if (!force && card.fetched && card.types && card.setTotal !== undefined && Date.now() - card.fetched < MAX_AGE_MS) return;
  try {
    const full = await getJSON(`${API}/${card.apiLang}/cards/${encodeURIComponent(card.id)}`);
    card.setName = full.set?.name || card.setName;
    card.setId = full.set?.id || card.setId;
    card.setTotal = full.set?.cardCount?.official || null;
    if (!card.releaseDate && card.setId) card.releaseDate = await setReleaseDate(card.apiLang, card.setId);
    card.localId = full.localId;
    card.rarity = full.rarity;
    card.types = typesOf(full);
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

// Date de sortie de la série (pour trier par âge), mise en cache dans le navigateur.
const SETS_KEY = "mes-cartes-pokemon-series-v1";
async function setReleaseDate(lang, setId) {
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(SETS_KEY)) || {}; } catch {}
  if (cache[setId]) return cache[setId];
  const set = await getJSON(`${API}/${lang}/sets/${encodeURIComponent(setId)}`).catch(() => null);
  const d = set?.releaseDate || null;
  if (d) { cache[setId] = d; localStorage.setItem(SETS_KEY, JSON.stringify(cache)); }
  return d;
}

// ---------- Tri et favoris ----------
const VIEW_KEY = "mes-cartes-pokemon-affichage-v1";
let view = { sort: "added", fav: false, type: "" };
try { view = { ...view, ...JSON.parse(localStorage.getItem(VIEW_KEY)) }; } catch {}
const saveView = () => localStorage.setItem(VIEW_KEY, JSON.stringify(view));
// Prix estimé d'une carte : la valeur saisie pour une carte gradée, sinon la médiane Vinted, sinon la tendance Cardmarket.
const estOf = (c) => (c.grader && c.manualPrice) || c.vinted?.med || cardmarketRow(c.pricing?.cardmarket, c.variant)?.estimate || null;
const dateOf = (c) => c.releaseDate || null;
function sortedCards() {
  const list = cards.filter((c) => (!view.fav || c.fav) && (!view.type || (c.types || []).includes(view.type)));
  const byNull = (a, b, f, dir) => { const x = f(a), y = f(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return x < y ? -dir : x > y ? dir : 0; };
  const cmp = {
    added: (a, b) => (b.added || 0) - (a.added || 0),
    "price-desc": (a, b) => byNull(a, b, estOf, -1),
    "price-asc": (a, b) => byNull(a, b, estOf, 1),
    set: (a, b) => (a.setName || "").localeCompare(b.setName || "", "fr") || byNull(a, b, (c) => parseInt(c.localId, 10) || null, 1),
    type: (a, b) => byNull(a, b, typeLabel, 1) || (a.name || "").localeCompare(b.name || "", "fr"),
    "age-old": (a, b) => byNull(a, b, dateOf, 1),
    "age-new": (a, b) => byNull(a, b, dateOf, -1),
    name: (a, b) => a.name.localeCompare(b.name, "fr"),
  }[view.sort] || (() => 0);
  return list.sort(cmp);
}
$("#sort").value = view.sort;
$("#sort").addEventListener("change", (e) => { view.sort = e.target.value; saveView(); render(); });
$("#type-filter").addEventListener("change", (e) => { view.type = e.target.value; saveView(); render(); });
function renderTypeFilter() {
  const sel = $("#type-filter");
  const all = [...new Set(cards.flatMap((c) => c.types || []))].sort((a, b) => a.localeCompare(b, "fr"));
  if (view.type && !all.includes(view.type)) all.push(view.type);
  sel.innerHTML = `<option value="">Tous les types</option>` + all.map((t) => `<option${t === view.type ? " selected" : ""}>${esc(t)}</option>`).join("");
}
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => { view.fav = t.dataset.fav === "1"; saveView(); render(); }));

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
    // Prix estimé = tendance du marché Cardmarket, sinon moyenne 30 jours, sinon moyenne.
    estimate: g("trend") ?? g("avg30") ?? g("avg"),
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

// ---------- Vinted (relevé par copier-coller) ----------
// Vinted interdit la collecte automatique : l'utilisateur ouvre la recherche Vinted, copie la page
// (Ctrl+A puis Ctrl+C) et la colle ici. Le site extrait les prix et calcule les statistiques.
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const round2 = (n) => Math.round(n * 100) / 100;

// Renvoie la liste des prix trouvés dans le texte collé.
function parseVinted(text) {
  const prices = [];
  // Prix au format Vinted : « 12,50 € » ou « € 12.50 ». On ignore le prix « inclus Protection acheteurs ».
  const re = /(?:(\d{1,5}(?:[  .]\d{3})*(?:[,.]\d{1,2})?)\s*€|€\s*(\d{1,5}(?:[,.]\d{1,2})?))/g;
  let m;
  while ((m = re.exec(text))) {
    const after = text.slice(re.lastIndex, re.lastIndex + 30);
    if (/^\s*(incl|inclu|\(?\s*protection|tout compris)/i.test(after)) continue;
    const raw = (m[1] || m[2]).replace(/[  ]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
    const v = parseFloat(raw);
    if (v > 0 && v < 100000) prices.push(v);
  }
  // Pas de « € » : on accepte une simple liste de nombres tapés à la main (ex. « 5 6,50 12 »).
  if (!prices.length) for (const t of text.split(/[\s;]+/)) { const v = parseFloat(t.replace(",", ".")); if (v > 0 && v < 100000) prices.push(v); }
  return prices;
}

// Statistiques, en écartant les prix aberrants (lots, boosters, autre carte…) avec la règle des quartiles.
function vintedStats(all, excluded = new Set()) {
  const kept = all.filter((_, i) => !excluded.has(i));
  if (!kept.length) return null;
  const s = [...kept].sort((a, b) => a - b);
  const q = (p) => { const i = (s.length - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
  const q1 = q(0.25), q3 = q(0.75), iqr = q3 - q1;
  const med = median(s);
  // Écarte ce qui sort des quartiles, ou vaut plus de 4 fois / moins d'un quart de la médiane.
  const ok = s.filter((v) => v <= med * 4 && v >= med / 4 && (s.length < 4 || (v >= q1 - 1.5 * iqr && v <= q3 + 1.5 * iqr)));
  return {
    t: Date.now(),
    n: ok.length,
    outliers: s.length - ok.length,
    avg: round2(ok.reduce((a, b) => a + b, 0) / ok.length),
    med: round2(median(ok)),
    low: ok[0],
    high: ok[ok.length - 1],
  };
}

function vintedRow(v) {
  if (!v) return null;
  return {
    site: "Vinted (annonces)",
    main: true,
    money: eur,
    avg: v.avg,
    low: v.low,
    high: v.high,
    extra: `Médiane ${eur(v.med)} · ${v.n} annonce${v.n > 1 ? "s" : ""}`,
    updated: v.t,
  };
}

function vintedURL(card) {
  return `https://www.vinted.fr/catalog?search_text=${encodeURIComponent(`${card.name} ${card.localId || ""}${card.localId && card.setTotal ? "/" + card.setTotal : ""}`.trim())}`;
}

// ---------- Bouton favori « Capturer Vinted » ----------
// Un simple marque-page : sur une page de recherche Vinted, il lit le titre et le prix de chaque annonce
// (texte des images) et revient sur ce site avec ces annonces dans l'adresse (#vinted=...).
const SITE_URL = "https://chntheoph.github.io/mes-cartes-pokemon/";
const PENDING_KEY = "mes-cartes-pokemon-vinted-en-cours";
const BOOKMARKLET = "javascript:" + encodeURIComponent(`(()=>{const S=${JSON.stringify(SITE_URL)};const seen=new Set();const a=[...document.querySelectorAll('[data-testid*="grid-item"] img')].map(i=>i.alt||'').filter(x=>/€/.test(x)).map(x=>{const m=x.match(/(\\d+(?:[.,]\\d+)?)\\s*€/);return[x.split(/, (?:marque|état|taille)\\s*:/i)[0].slice(0,120),m?parseFloat(m[1].replace(',','.')):0]}).filter(x=>x[1]>0&&!seen.has(x.join('|'))&&seen.add(x.join('|')));if(!a.length){alert('Aucune annonce trouvée : utilise ce bouton sur une page de recherche Vinted.');return}location.href=S+'#vinted='+encodeURIComponent(JSON.stringify({q:new URLSearchParams(location.search).get('search_text')||'',a}))})()`);

const norm = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
// Annonces à écarter d'office : cartes gradées, lots, objets dérivés, rééditions…
const NOT_CARD = /\b(psa|pca|cgc|ccc|bgs|sgc|collect ?aura|grade[es]*|grading|lots?|lote|pack|sweat|t-?shirt|pull|pyjama|peluches?|figurines?|figuras?|classeur|portfolio|boosters?|display|coffret|etb|proxy|custom|fan ?art|reprint|repliques?|faux|fake|metal|gold|dore|jouets?|posters?|affiches?|tapis|playmat|sleeves?|jetons?|pins?|stickers?|autocollants?|mug|cosplay)\b/;
const LANG_WORDS = { fr: /\b(anglaise?|english|anglais|eng|japonaise?|japanese|jap|jp|allemande?|german|italienne?|espagnole?|chinoise?|coreenne?|korean)\b/, en: /\b(francaise?|fr|vf|japonaise?|japanese|jap|jp)\b/ };
function autoExclude(card, items) {
  const name = norm(card.name).split(/[\s-]+/)[0];
  const n = String(card.localId || "").replace(/^0+/, "");
  const hasNum = (t) => n && new RegExp(`(^|[^0-9])0*${n}(\\s*/\\s*\\d+|[^0-9]|$)`).test(t);
  // Numéro complet, ex. « 4/102 » : le plus sûr pour reconnaître la carte.
  const hasFull = (t) => n && card.setTotal && new RegExp(`(^|[^0-9])0*${n}\\s*/\\s*0*${card.setTotal}([^0-9]|$)`).test(t);
  const titles = items.map((it) => norm(it.t));
  const withNum = titles.filter((t) => hasNum(t)).length;
  const withFull = titles.filter((t) => hasFull(t)).length;
  const langRe = LANG_WORDS[card.lang];
  const celeb = /celebration/.test(norm(card.setName));
  const out = new Set();
  titles.forEach((t, i) => {
    if (!t) return;
    if (NOT_CARD.test(t)) out.add(i);
    else if (name && !t.includes(name)) out.add(i);
    else if (withFull >= 2 && !hasFull(t)) out.add(i);
    else if (withFull < 2 && withNum >= 3 && !hasNum(t)) out.add(i);
    else if (langRe && langRe.test(t)) out.add(i);
    else if (!celeb && /\b(30 ans|celebrations?|anniversaire)\b/.test(t)) out.add(i);
  });
  return out;
}

// ---------- Relevé Vinted en un clic ----------
// « Prix Vinted » ouvre directement la recherche Vinted de la carte. Sur Vinted, un clic sur le favori
// ramène les annonces ici : le site trie, calcule et enregistre tout seul.
const FAVORI_KEY = "mes-cartes-pokemon-favori-ok";
const QUEUE_KEY = "mes-cartes-pokemon-vinted-file";

function goVinted(card) {
  if (!localStorage.getItem(FAVORI_KEY)) return openSetup(card);
  localStorage.setItem(PENDING_KEY, card.uid);
  location.href = vintedURL(card);
}

function openSetup(card) {
  const dlg = document.createElement("dialog");
  dlg.className = "vinted-dialog";
  dlg.innerHTML = `
    <form method="dialog">
      <h3>Une seule fois : ajoute le favori « Capturer Vinted »</h3>
      <ol class="steps">
        <li>Affiche la barre des favoris de Chrome : <b>Ctrl+Maj+B</b> (sur Mac : Cmd+Maj+B).</li>
        <li><b>Glisse</b> ce bouton jaune dans la barre des favoris : <a class="bookmarklet" href="${esc(BOOKMARKLET)}" onclick="event.preventDefault(); alert('Ne clique pas ici : glisse ce bouton dans ta barre de favoris.');">Capturer Vinted</a></li>
      </ol>
      <p class="note">C'est un simple marque-page, rien à installer. Ensuite, pour chaque carte : clique sur « Prix Vinted », puis sur le favori dans la page Vinted. Le site calcule et enregistre tout seul.</p>
      <div class="row-between">
        <button value="manual" class="ghost">Saisir les prix à la main</button>
        <button value="ok">C'est fait, aller sur Vinted</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", () => {
    dlg.remove();
    if (dlg.returnValue === "ok") { localStorage.setItem(FAVORI_KEY, "1"); goVinted(card); }
    else if (dlg.returnValue === "manual") openVinted(card);
  });
  dlg.showModal();
}

function saveVinted(card, stats) {
  card.vinted = stats;
  card.vintedHist = [...(card.vintedHist || []), { t: stats.t, med: stats.med, n: stats.n }].slice(-50);
  save(); render(); snapshot();
}

function toast(html, ms = 0) {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = html;
  document.body.appendChild(el);
  if (ms) setTimeout(() => el.remove(), ms);
  return el;
}

// Au retour du favori : on lit les annonces dans l'adresse, on trie, on calcule et on enregistre.
function checkVintedReturn() {
  const m = location.hash.match(/^#vinted=(.+)$/);
  if (!m) return;
  history.replaceState(null, "", location.pathname + location.search);
  let data;
  try { data = JSON.parse(decodeURIComponent(m[1])); } catch { return; }
  localStorage.setItem(FAVORI_KEY, "1");
  const items = (data.a || []).map(([t, p]) => ({ t: String(t), p: +p })).filter((x) => x.p > 0);
  const pendingUid = localStorage.getItem(PENDING_KEY);
  let card = cards.find((c) => c.uid === pendingUid);
  if (!card) card = cards.find((c) => norm(vintedURL(c)).includes(encodeURIComponent(data.q).toLowerCase()) || norm(`${c.name} ${c.localId || ""}`.trim()) === norm(data.q));
  if (!card) { alert("Annonces reçues, mais je ne sais pas pour quelle carte. Clique d'abord sur « Prix Vinted » de la carte."); return; }
  localStorage.removeItem(PENDING_KEY);
  const excluded = autoExclude(card, items);
  const stats = vintedStats(items.map((x) => x.p), excluded);
  let queue = [];
  try { queue = JSON.parse(localStorage.getItem(QUEUE_KEY)) || []; } catch {}
  queue = queue.filter((u) => u !== card.uid && cards.some((c) => c.uid === u));
  if (!stats) {
    localStorage.removeItem(QUEUE_KEY);
    return openVinted(card, items, excluded);
  }
  saveVinted(card, stats);
  const label = `${esc(card.name)}${card.localId ? " n° " + esc(card.localId) : ""}`;
  const summary = `<b>${label}</b> : médiane ${eur(stats.med)} (${stats.n} annonce${stats.n > 1 ? "s" : ""}, de ${eur(stats.low)} à ${eur(stats.high)})`;
  if (queue.length) {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    const next = cards.find((c) => c.uid === queue[0]);
    const el = toast(`${summary}<br>Carte suivante dans 3 secondes : ${esc(next.name)} (encore ${queue.length}). <button class="link" data-t="stop">Arrêter</button>`);
    const timer = setTimeout(() => goVinted(next), 3000);
    el.querySelector('[data-t="stop"]').onclick = () => { clearTimeout(timer); localStorage.removeItem(QUEUE_KEY); el.remove(); toast("Relevé arrêté.", 3000); };
  } else {
    localStorage.removeItem(QUEUE_KEY);
    const el = toast(`✓ ${summary}. <button class="link" data-t="see">Voir les annonces</button> <button class="link" data-t="x">OK</button>`, 15000);
    el.querySelector('[data-t="see"]').onclick = () => { el.remove(); openVinted(card, items, excluded); };
    el.querySelector('[data-t="x"]').onclick = () => el.remove();
  }
}

// Relever toutes les cartes à la suite : un clic sur le favori par carte.
function vintedAll() {
  const list = sortedCards();
  if (!list.length) return;
  localStorage.setItem(QUEUE_KEY, JSON.stringify(list.map((c) => c.uid)));
  goVinted(list[0]);
}

function openVinted(card, captured = null, excludedInit = null) {
  const dlg = document.createElement("dialog");
  dlg.className = "vinted-dialog";
  dlg.innerHTML = `
    <form method="dialog">
      <h3>Prix Vinted : ${esc(card.name)} ${card.localId ? "n° " + esc(card.localId) : ""}</h3>
      ${captured ? "" : `
      <ol class="steps">
        <li><a href="${esc(vintedURL(card))}" target="_blank" rel="noopener">Ouvre la recherche Vinted</a> (nouvel onglet).</li>
        <li>Copie la page (Ctrl+A, Ctrl+C) et colle-la ci-dessous, ou tape les prix.</li>
      </ol>
      <textarea name="paste" rows="3" placeholder="Ou colle ici la page Vinted, ou tape des prix (ex. 4,50 6 7,90)"></textarea>`}
      <div class="vinted-found"></div>
      <div class="vinted-preview"></div>
      <div class="row-between">
        <button value="cancel" class="ghost">Annuler</button>
        <button value="ok" disabled>Enregistrer</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const ta = $("textarea", dlg), found = $(".vinted-found", dlg), prev = $(".vinted-preview", dlg), ok = $('button[value="ok"]', dlg);
  let items = captured || [], excluded = excludedInit ? new Set(excludedInit) : captured ? autoExclude(card, captured) : new Set(), stats = null;
  const update = () => {
    stats = vintedStats(items.map((x) => x.p), excluded);
    const kept = items.length - excluded.size;
    found.innerHTML = items.length
      ? `<p class="note">${items.length} annonce(s) lue(s), ${kept} gardée(s)${captured ? " (cartes gradées, lots, objets et autres cartes écartés d'office)" : ""}. Clique sur une annonce pour la garder ou l'écarter.</p>` +
        (captured
          ? `<ul class="vlist">${items.map((x, i) => `<li><button type="button" class="chip${excluded.has(i) ? " off" : ""}" data-i="${i}"><b>${eur(x.p)}</b> ${esc(x.t)}</button></li>`).join("")}</ul>`
          : items.map((x, i) => `<button type="button" class="chip${excluded.has(i) ? " off" : ""}" data-i="${i}">${eur(x.p)}</button>`).join(""))
      : ta && ta.value.trim() ? `<p class="note">Aucun prix trouvé dans ce texte.</p>` : captured ? `<p class="note">Aucune annonce reçue.</p>` : "";
    found.querySelectorAll(".chip").forEach((b) => (b.onclick = () => { const i = +b.dataset.i; excluded.has(i) ? excluded.delete(i) : excluded.add(i); update(); }));
    prev.innerHTML = stats
      ? `<div class="totals"><div class="total">Moyenne<b>${eur(stats.avg)}</b></div><div class="total">Médiane<b>${eur(stats.med)}</b></div><div class="total">Plus bas<b>${eur(stats.low)}</b></div><div class="total">Plus haut<b>${eur(stats.high)}</b></div></div>` +
        (stats.outliers ? `<p class="note">${stats.outliers} prix très éloigné(s) des autres ignoré(s) automatiquement.</p>` : "")
      : "";
    ok.disabled = !stats;
  };
  if (ta) ta.addEventListener("input", () => { items = parseVinted(ta.value).map((p) => ({ t: "", p })); excluded = new Set(); update(); });
  update();
  dlg.addEventListener("close", () => {
    if (dlg.returnValue === "ok" && stats) {
      if (captured && card.vinted && card.vintedHist?.length) card.vintedHist.pop(); // on remplace le relevé de tout à l'heure
      saveVinted(card, stats);
    }
    dlg.remove();
  });
  dlg.showModal();
}

const GRADERS = { PSA: "PSA", PCA: "PCA", CGC: "CGC", BGS: "BGS (Beckett)", CA: "Collect Aura", SGC: "SGC", autre: "Autre société" };
function searchLinks(card) {
  const gradeTxt = card.grader && card.grader !== "autre" ? ` ${card.grader === "CA" ? "Collect Aura" : card.grader} ${card.grade || ""}` : "";
  const q = encodeURIComponent(`${card.name} ${card.localId || ""} ${card.setName || ""}${gradeTxt}`.trim());
  const qShort = encodeURIComponent(`${card.name} ${card.localId || ""}`.trim());
  return [
    [card.grader ? "eBay (ventes gradées terminées)" : "eBay (ventes terminées)", `https://www.ebay.fr/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1`],
    ["Cardmarket", `https://www.cardmarket.com/fr/Pokemon/Products/Search?searchString=${encodeURIComponent(card.name)}`],
    ["Vinted", vintedURL(card)],
    ["Leboncoin", `https://www.leboncoin.fr/recherche?text=${qShort}`],
  ];
}

// ---------- Affichage ----------
const VARIANTS = { normal: "Normale", reverse: "Reverse", holo: "Holo" };
const LANGS = { fr: "Français", en: "Anglais", jp: "Japonais", autre: "Autre" };

function render() {
  $("#count").textContent = cards.length ? `(${cards.reduce((s, c) => s + c.qty, 0)} cartes)` : "";
  const box = $("#collection");
  if (!cards.length) { box.innerHTML = `<p class="status">Aucune carte pour l'instant. Cherche une carte ci-dessus pour l'ajouter.</p>`; $("#totals").innerHTML = ""; renderBanner(0, 0); return; }

  let totEst = 0, totLow = 0, totHigh = 0, missing = 0;
  box.innerHTML = "";
  renderTypeFilter();
  const shown = new Set(sortedCards());
  const nFav = cards.filter((c) => c.fav).reduce((s, c) => s + c.qty, 0);
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", (t.dataset.fav === "1") === view.fav));
  $("#fav-count").textContent = nFav ? ` (${nFav})` : "";
  let favEst = 0;
  for (const card of [...shown, ...cards.filter((c) => !shown.has(c))]) {
    const rows = [vintedRow(card.vinted), cardmarketRow(card.pricing?.cardmarket, card.variant), tcgplayerRow(card.pricing?.tcgplayer, card.variant)].filter(Boolean);
    const vt = card.vinted;
    const cm = rows.find((r) => r.site === "Cardmarket");
    const est = estOf(card);
    const manual = card.grader && card.manualPrice;
    const ref = vt ? { low: vt.low, high: vt.high } : cm;
    if (est) { totEst += est * card.qty; totLow += (manual ? est : ref?.low ?? est) * card.qty; totHigh += (manual ? est : ref?.high ?? est) * card.qty; }
    else if (card.fetched) missing += card.qty;
    if (est && card.fav) favEst += est * card.qty;
    if (!shown.has(card)) continue;

    const el = document.createElement("article");
    el.className = "card";
    const table = rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Site</th><th>Moyenne</th><th>Plus bas</th><th>Plus haut</th><th>Autre</th><th>Relevé</th></tr></thead><tbody>${rows
          .map((r) => `<tr${r.main ? ' class="main"' : ""}><td>${esc(r.site)}</td><td><b>${r.money(r.avg)}</b></td><td class="low">${r.money(r.low)}</td><td class="high">${r.money(r.high)}</td><td>${esc(r.extra)}</td><td>${r.updated ? new Date(r.updated).toLocaleDateString("fr-FR") : "—"}</td></tr>`)
          .join("")}</tbody></table></div>`
      : `<p class="status">${card.error ? "Erreur : " + esc(card.error) : card.fetched ? "Aucun prix publié pour cette carte." : "Chargement des prix…"}</p>`;

    el.innerHTML = `
      ${card.image ? `<img src="${esc(card.image + "/low.webp")}" alt="${esc(card.name)}">` : `<div class="noimg">Pas d'image</div>`}
      <div>
        <button class="star ${card.fav ? "on" : ""}" data-act="fav" title="${card.fav ? "Retirer des favoris" : "Ajouter aux favoris"}">${card.fav ? "★" : "☆"}</button>
        <h3>${esc(card.name)} ${card.localId ? "n° " + esc(card.localId) : ""}${est ? ` <span class="est">≈ ${eur(est)}${card.qty > 1 ? ` l'unité · ${eur(est * card.qty)} au total` : ""}</span>` : ""}${card.grader ? ` <span class="grade">${esc(GRADERS[card.grader] || card.grader)}${card.grade ? " " + esc(card.grade) : ""}</span>` : ""}</h3>
        ${card.grader ? `<div class="gnote">${manual ? `Prix estimé = ta valeur pour la carte gradée.` : `Carte gradée : les prix ci-dessous sont ceux de la carte <b>non gradée</b>. Une carte gradée vaut souvent bien plus (surtout en note 9 ou 10). Clique sur « Modifier » pour saisir sa valeur, par exemple d'après les ventes eBay ci-dessous.`}</div>` : ""}
        <div class="meta">${esc(card.setName || card.id)}${card.releaseDate ? " (" + esc(card.releaseDate.slice(0, 4)) + ")" : ""} · ${esc(VARIANTS[card.variant])} · ${esc(LANGS[card.lang])} · ${esc(card.cond)} · ×${card.qty}${card.rarity ? " · " + esc(card.rarity) : ""}${typeLabel(card) ? " · " + esc(typeLabel(card)) : ""}</div>
        ${vt ? "" : `<div class="vnote">Pas encore de prix Vinted pour cette carte. <button class="link" data-act="vinted">Relever les prix Vinted</button></div>`}
        ${vt && Date.now() - vt.t > 14 * 86400000 ? `<div class="vnote">Relevé Vinted de plus de 2 semaines. <button class="link" data-act="vinted">Le refaire</button></div>` : ""}
        ${table}
        <div class="links">Chercher aussi : ${searchLinks(card).map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join("")}</div>
        <div class="card-actions">
          <button data-act="vinted">Prix Vinted</button>
          <button class="ghost" data-act="edit">Modifier</button>
          <button class="ghost" data-act="refresh">Actualiser</button>
          <button class="ghost" data-act="del">Retirer</button>
        </div>
      </div>`;
    el.querySelector('[data-act="del"]').onclick = () => { if (confirm(`Retirer ${card.name} ?`)) { cards = cards.filter((c) => c.uid !== card.uid); save(); render(); } };
    el.querySelector('[data-act="edit"]').onclick = () => openAdd(card, card);
    el.querySelector('[data-act="fav"]').onclick = () => { card.fav = !card.fav; save(); render(); };
    el.querySelector('[data-act="refresh"]').onclick = () => refresh(card, true);
    el.querySelectorAll('[data-act="vinted"]').forEach((b) => (b.onclick = () => goVinted(card)));
    box.appendChild(el);
  }
  if (!shown.size) box.innerHTML = `<p class="status">${view.fav ? "Aucun favori pour l'instant. Clique sur l'étoile ☆ d'une carte pour l'ajouter." : view.type ? "Aucune carte de ce type." : ""}</p>`;
  $("#totals").innerHTML = `
    <div class="total">Fourchette basse<b>${eur(totLow)}</b></div>
    <div class="total">Fourchette haute<b>${eur(totHigh)}</b></div>
    ${nFav ? `<div class="total">Favoris<b>${eur(favEst)}</b></div>` : ""}`;
  renderBanner(totEst, missing);
}

// ---------- Prix estimé total (bandeau du haut) ----------
function loadHist() { try { return JSON.parse(localStorage.getItem(HIST_KEY)) || []; } catch { return []; } }
const fmtDate = (t) => new Date(t).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });

function renderBanner(total, missing) {
  const box = $("#banner");
  const priced = cards.filter((c) => c.fetched);
  if (!cards.length) { box.innerHTML = `<div class="big">—</div><div class="small">Ajoute des cartes pour voir la valeur estimée de ta collection.</div>`; return; }
  const oldest = priced.length ? Math.min(...priced.map((c) => c.fetched)) : null;
  const hist = loadHist();
  const prev = hist.length > 1 ? hist[hist.length - 2] : null;
  let delta = "";
  if (prev && prev.total > 0) {
    const d = total - prev.total, pct = (d / prev.total) * 100;
    const cls = d >= 0 ? "up" : "down";
    delta = `<span class="${cls}">${d >= 0 ? "▲ +" : "▼ "}${eur(d)} (${pct >= 0 ? "+" : ""}${pct.toFixed(1)} %)</span> depuis le ${new Date(prev.t).toLocaleDateString("fr-FR")}`;
  }
  box.innerHTML = `
    <div class="label">Prix estimé total de ma collection</div>
    <div class="big">${eur(total)}</div>
    <div class="small">${delta ? delta + " · " : ""}${oldest ? `Prix du ${new Date(oldest).toLocaleDateString("fr-FR")}, prochaine mise à jour ${fmtDate(oldest + MAX_AGE_MS)}` : "Chargement des prix…"}${missing ? ` · ${missing} carte(s) sans prix publié` : ""}</div>`;
}

// Garde un point d'historique par mise à jour (au plus un tous les deux jours) pour suivre l'évolution.
function snapshot() {
  const est = cards.reduce((s, c) => s + (estOf(c) || 0) * c.qty, 0);
  if (!cards.length || !est) return;
  const hist = loadHist();
  const last = hist[hist.length - 1];
  if (last && Date.now() - last.t < MAX_AGE_MS - 3600 * 1000) { last.total = est; }
  else hist.push({ t: Date.now(), total: est });
  localStorage.setItem(HIST_KEY, JSON.stringify(hist.slice(-200)));
  render();
}

// ---------- Actions globales ----------
$("#vinted-all").addEventListener("click", () => vintedAll());
$("#refresh-all").addEventListener("click", async (e) => {
  e.target.disabled = true;
  for (const c of cards) await refresh(c, true);
  snapshot();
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

// Au chargement : affiche, puis rafraîchit les prix de plus de deux jours.
render();
checkVintedReturn();
(async () => { for (const c of cards) await refresh(c); snapshot(); })();
// Si la page reste ouverte, on revérifie toutes les heures.
setInterval(async () => { for (const c of cards) await refresh(c); snapshot(); }, 3600 * 1000);
