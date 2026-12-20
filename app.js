// BipBourse — appli web (iPhone + PC). Analyse seulement : aucun achat réel.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, onSnapshot, setDoc, getDoc,
  deleteDoc, query, orderBy, limit, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import {
  getMessaging, getToken, onMessage, isSupported
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging.js";

// ---------------------------------------------------------------- configuration
const firebaseConfig = {
  apiKey: "AIzaSyDXRJlzhqSjfeD_QS4rbrVgCR0Yq8crSpA",
  authDomain: "bipbourse-a7d7c.firebaseapp.com",
  projectId: "bipbourse-a7d7c",
  storageBucket: "bipbourse-a7d7c.firebasestorage.app",
  messagingSenderId: "91290447837",
  appId: "1:91290447837:web:051b9dff7261d549d21034",
};
const CLE_WEB_PUSH = "BEk1WDa4qgziWhURD8CeRWSQZ_Dsqp-HqceqJgkHT5otSqUG0AA9JW7nlCSUHzYR1o7ThXpxqbeU2uEFVmhi6Us";
// Comptes autorisés : chaque adresse a son propre espace (suivies, Entraînement, réglages, notifications).
const PROFILS = {
  "soumagnasevan@gmail.com": "moi",
  "marlene.soumagnas@gmail.com": "papa",
};
let PID = "moi";
const REGLAGES_DEFAUT = { capital: 20, mise: 10, frais: "fixe" };
const VERSION_APPLI = 14;
const NOTIF_DEFAUT = { achat: true, mouvement: true, brief: true };
const FRAIS_NOMS = { aucun: "Sans frais", fixe: "1 € par ordre", pct: "0,5 % (1,99 € minimum)" };

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = "fr";
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

// ---------------------------------------------------------------- pas de zoom (iPhone + PC)
(function bloquerZoom() {
  const stop = (e) => e.preventDefault();
  ["gesturestart", "gesturechange", "gestureend"].forEach((t) => document.addEventListener(t, stop, { passive: false }));
  document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  let dernierTouch = 0;
  document.addEventListener("touchend", (e) => {
    const t = Date.now();
    if (t - dernierTouch < 300 && !e.target.closest("input, textarea, select")) e.preventDefault();
    dernierTouch = t;
  }, { passive: false });
  document.addEventListener("dblclick", stop, { passive: false });
  window.addEventListener("wheel", (e) => { if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { passive: false });
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && ["+", "-", "=", "0", "_", "Add", "Subtract"].includes(e.key)) e.preventDefault();
  });
})();

// ---------------------------------------------------------------- outils
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nb = (x, dec = 2) => (x == null || isNaN(x)) ? "—" : Number(x).toLocaleString("fr-FR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const pct = (x, dec = 1) => (x == null || isNaN(x)) ? "—" : (x > 0 ? "+" : x < 0 ? "−" : "") + nb(Math.abs(x), dec) + " %";
const signe = (x, d = "€") => (x == null || isNaN(x)) ? "—" : (x > 0 ? "+" : x < 0 ? "−" : "") + nb(Math.abs(x)) + " " + d;
const coul = (x) => x > 0 ? "vert" : x < 0 ? "rouge" : "gris";
const dev = (sym) => (sym && !sym.includes(".") && !sym.startsWith("^")) ? "$" : "€";
const aujourdhui = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const dateFr = (iso) => {
  if (!iso) return "";
  const d = new Date(iso + "T12:00:00");
  const auj = aujourdhui();
  const hier = new Date(Date.now() - 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  if (iso === auj) return "Aujourd'hui";
  if (iso === hier) return "Hier";
  return d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
};
const heure = (ts) => ts?.toDate ? ts.toDate().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }) : "";
const ilYa = (ts) => {
  if (!ts?.toDate) return "jamais";
  const m = Math.round((Date.now() - ts.toDate().getTime()) / 60000);
  if (m < 1) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  return `le ${ts.toDate().toLocaleDateString("fr-FR")} à ${heure(ts)}`;
};
function fraisOrdre(montant, mode) {
  if (mode === "aucun") return 0;
  if (mode === "pct") return Math.max(montant * 0.005, 1.99);
  return 1;
}
function toast(texte, ms = 3500) {
  const t = $("#toast");
  t.innerHTML = texte;
  t.classList.remove("cache", "toast-anim");
  void t.offsetWidth; // relance l'animation d'entrée
  t.classList.add("toast-anim");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("cache"), ms);
}
function ouvrirFenetre(html) {
  $("#fenetre-boite").innerHTML = html;
  $("#fenetre").classList.remove("cache");
}
function fermerFenetre() { $("#fenetre").classList.add("cache"); }
$("#fenetre").addEventListener("click", (e) => { if (e.target.id === "fenetre" || e.target.closest("[data-fermer]")) fermerFenetre(); });

function etatBourse() {
  const p = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" }));
  const h = p.getHours() + p.getMinutes() / 60, j = p.getDay();
  const ouverte = j >= 1 && j <= 5 && h >= 9 && h < 17.5;
  $("#etat-bourse").innerHTML = ouverte ? '<span class="lime">● Bourse de Paris ouverte</span>' : '<span class="gris">○ Bourse de Paris fermée</span>';
}

// ---------------------------------------------------------------- données (temps réel)
const D = {
  univers: [], moi: {}, entrMoi: null, entrRobot: null, marche: null, alertes: [], etat: null,
  cours: {}, utilisateur: null,
};
const abonnements = [];
const coursAbos = {};
let rendreProgramme = null;
function rafraichir() {
  if (rendreProgramme) return;
  rendreProgramme = requestAnimationFrame(() => { rendreProgramme = null; rendre(); });
}
function suivreCours(sym) {
  if (!sym || coursAbos[sym]) return;
  coursAbos[sym] = onSnapshot(doc(db, "cours", sym.replace("/", "_")), (s) => {
    D.cours[sym] = s.exists() ? s.data() : { manquant: true };
    rafraichir();
  }, () => {});
}
const prixDe = (sym) => D.cours[sym]?.prix ?? null;
function reglages() {
  return { ...REGLAGES_DEFAUT, ...Object.fromEntries(Object.entries(D.moi).filter(([k]) => k in REGLAGES_DEFAUT)) };
}
function demarrerDonnees() {
  const ecoute = (ref, fn) => abonnements.push(onSnapshot(ref, fn, (e) => console.warn(e)));
  ecoute(doc(db, "meta", "univers"), (s) => { D.univers = s.data()?.liste || []; rafraichir(); });
  ecoute(doc(db, "utilisateur", PID), (s) => {
    D.moi = s.data() || {};
    (D.moi.favoris || []).forEach((f) => suivreCours(f.s));
    majSerieVisites();
    if (D.moi.theme && D.moi.theme !== themeActuel()) appliquerTheme(D.moi.theme, true);
    rafraichir();
  });
  ecoute(doc(db, "entrainement", PID), (s) => {
    D.entrMoi = s.exists() ? s.data() : null;
    (D.entrMoi?.positions || []).forEach((p) => suivreCours(p.sym));
    rafraichir();
  });
  ecoute(doc(db, "entrainement", "robot"), (s) => {
    D.entrRobot = s.exists() ? s.data() : null;
    (D.entrRobot?.positions || []).forEach((p) => suivreCours(p.sym));
    rafraichir();
  });
  ecoute(doc(db, "marche", "jour"), (s) => { D.marche = s.data() || null; rafraichir(); });
  ecoute(doc(db, "etat", "robot"), (s) => { D.etat = s.data() || null; rafraichir(); });
  ecoute(query(collection(db, "alertes"), orderBy("ts", "desc"), limit(150)), (s) => {
    D.alertes = s.docs.map((d) => d.data());
    // anciennes alertes sans mini-courbe : on lit la courbe dans les cours (30 plus récentes)
    D.alertes.slice(0, 30).forEach((a) => { if (!a.mini) suivreCours(a.sym); });
    rafraichir();
  });
}
async function sauverMoi(changements) {
  await setDoc(doc(db, "utilisateur", PID), changements, { merge: true });
}

// ---------------------------------------------------------------- connexion Google
const fournisseur = new GoogleAuthProvider();
fournisseur.setCustomParameters({ prompt: "select_account" });

$("#btn-google").addEventListener("click", async () => {
  $("#connexion-erreur").classList.add("cache");
  try {
    await signInWithPopup(auth, fournisseur);
  } catch (e) {
    if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/cancelled-popup-request"].includes(e.code)) {
      await signInWithRedirect(auth, fournisseur);
    } else if (e.code !== "auth/popup-closed-by-user") {
      montrerErreurConnexion("La connexion n'a pas marché (" + e.code + "). Réessaie.");
    }
  }
});
getRedirectResult(auth).catch((e) => montrerErreurConnexion("La connexion n'a pas marché (" + e.code + ")."));
function montrerErreurConnexion(t) {
  const el = $("#connexion-erreur");
  el.textContent = t;
  el.classList.remove("cache");
}
function montrerEcran(id) {
  ["chargement", "connexion", "appli"].forEach((x) => $("#" + x).classList.toggle("cache", x !== id));
}

onAuthStateChanged(auth, async (u) => {
  if (!u) { D.utilisateur = null; montrerEcran("connexion"); return; }
  const profil = PROFILS[(u.email || "").toLowerCase()];
  if (!profil || !u.emailVerified) {
    await signOut(auth);
    montrerEcran("connexion");
    montrerErreurConnexion(`Accès refusé pour ${u.email}. Seuls les comptes autorisés peuvent entrer.`);
    return;
  }
  PID = profil;
  D.utilisateur = u;
  montrerEcran("appli");
  appliquerTheme(themeActuel(), true);
  etatBourse();
  setInterval(etatBourse, 60000);
  demarrerDonnees();
  preparerMessagesPremierPlan();
  rendre();
});

// ---------------------------------------------------------------- navigation
window.addEventListener("hashchange", () => { $("#contenu").scrollTop = 0; rendre(); });
function routeActuelle() {
  const h = location.hash.replace(/^#/, "") || "accueil";
  const [page, ...reste] = h.split("/");
  return { page, arg: decodeURIComponent(reste.join("/")) };
}
const PAGES = {};
function rendre() {
  if (!D.utilisateur) return;
  const { page, arg } = routeActuelle();
  const fn = PAGES[page] || PAGES.accueil;
  document.querySelectorAll("#menu a").forEach((a) => a.classList.toggle("actif", a.dataset.page === (page === "fiche" ? "" : page)));
  // garder ce que l'utilisateur est en train de taper
  const actif = document.activeElement;
  const garde = actif && actif.id && actif.tagName === "INPUT" ? { id: actif.id, v: actif.value, pos: actif.selectionStart } : null;
  const nouvellePage = page + "/" + arg !== dernierePage;
  dernierePage = page + "/" + arg;
  const contenu = $("#contenu");
  contenu.innerHTML = bandeauPleinEcran() + fn(arg);
  if (nouvellePage) {
    contenu.classList.remove("entree");
    void contenu.offsetWidth;
    contenu.classList.add("entree");
    compterChiffres(contenu);
  }
  if (garde) {
    const el = document.getElementById(garde.id);
    if (el) { el.value = garde.v; el.focus(); try { el.setSelectionRange(garde.pos, garde.pos); } catch {} }
  }
  apresRendu.forEach((f) => f());
  apresRendu.length = 0;
}
const apresRendu = [];
let dernierePage = null;

// ---------------------------------------------------------------- actions (délégation de clics)
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const a = el.dataset.action, v = el.dataset.v;
  haptique(["confirmer-achat", "confirmer-vente"].includes(a) ? "fort" : "leger");
  try {
    if (a === "ouvrir") location.hash = v;
    else if (a === "filtre-alertes") { etatUI.filtre = v; rendre(); }
    else if (a === "explique") { etatUI.explique.has(v) ? etatUI.explique.delete(v) : etatUI.explique.add(v); rendre(); }
    else if (a === "explique-plus") fenetreExplication(v);
    else if (a === "theme") { appliquerTheme(v); rendre(); toast(`🎨 Thème « ${esc(THEMES.find((t) => t[0] === v)?.[1] || v)} »`, 1800); }
    else if (a === "fermer-bandeau") { sessionStorage.setItem("bandeau-ferme", "1"); rendre(); }
    else if (a === "periode") { etatUI.periode = Number(v); rendre(); }
    else if (a === "suivre") await basculerFavori(v, el.dataset.n);
    else if (a === "acheter") fenetreAchat(v, el.dataset.n, el.dataset.pourquoi || "");
    else if (a === "confirmer-achat") await confirmerAchat();
    else if (a === "vendre") fenetreVente(v, Number(el.dataset.part));
    else if (a === "confirmer-vente") await confirmerVente(v, Number(el.dataset.part));
    else if (a === "notifs") await activerNotifications();
    else if (a === "test-notif") testerNotification();
    else if (a === "deconnexion") { await signOut(auth); location.hash = ""; location.reload(); }
    else if (a === "ajouter-symbole") await ajouterSymbole();
    else if (a === "reinit") fenetreReinit();
    else if (a === "confirmer-reinit") await reinitialiser();
  } catch (err) {
    console.error(err);
    toast("❌ " + esc(err.message || err));
  }
});
document.addEventListener("change", async (e) => {
  const el = e.target;
  if (el.dataset.decor) {
    localStorage.setItem("bipbourse-decor", el.checked ? "oui" : "non");
    dessinerDecor();
    return;
  }
  if (el.dataset.notif) {
    await sauverMoi({ notif: { ...NOTIF_DEFAUT, ...(D.moi.notif || {}), [el.dataset.notif]: el.checked } });
    toast("✅ Enregistré");
  } else if (el.dataset.reglage) {
    let val = el.value;
    if (el.dataset.reglage !== "frais") {
      val = Number(String(val).replace(",", "."));
      if (!(val > 0)) { toast("Mets un nombre plus grand que 0."); return; }
    }
    await sauverMoi({ [el.dataset.reglage]: val });
    toast("✅ Enregistré");
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "recherche-suivies" || e.target.id === "recherche-achat") {
    etatUI[e.target.id] = e.target.value;
    const zone = document.getElementById(e.target.id + "-res");
    if (zone) zone.innerHTML = resultatsRecherche(e.target.value, e.target.id === "recherche-achat" ? "acheter" : "suivre");
  }
  if (e.target.id === "achat-montant") majResumeAchat();
});
const etatUI = { filtre: "tout", periode: 130, explique: new Set() };

// ---------------------------------------------------------------- recherche dans la liste des actions
function rechercher(texte) {
  const t = texte.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (t.length < 1) return [];
  const liste = [...D.univers];
  (D.moi.favoris || []).forEach((f) => { if (!liste.some((x) => x.s === f.s)) liste.push({ s: f.s, n: f.n, g: "Favoris" }); });
  return liste.filter((x) => (x.n + " " + x.s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(t)).slice(0, 30);
}
function resultatsRecherche(texte, action) {
  const r = rechercher(texte);
  if (!texte.trim()) return "";
  if (!r.length) return `<div class="vide petit">Aucune action trouvée dans la liste du robot.</div>`;
  return r.map((x) => {
    const suivie = (D.moi.favoris || []).some((f) => f.s === x.s);
    const bouton = action === "acheter"
      ? `<button class="btn btn-petit btn-lime" data-action="acheter" data-v="${esc(x.s)}" data-n="${esc(x.n)}">Acheter</button>`
      : `<button class="btn btn-petit ${suivie ? "actif" : ""}" data-action="suivre" data-v="${esc(x.s)}" data-n="${esc(x.n)}">${suivie ? "★ Suivie" : "☆ Suivre"}</button>`;
    return `<div class="liste-ligne"><div data-action="ouvrir" data-v="#fiche/${esc(x.s)}"><div class="nom">${esc(x.n)}</div><div class="petit gris">${esc(x.s)} · ${esc(x.g || "")}</div></div>${bouton}</div>`;
  }).join("");
}

// ================================================================ PAGE : Accueil « cockpit »
let jaugeAnimee = false;
function humeurMarche(m) {
  const tot = (m?.nb_hausse || 0) + (m?.nb_baisse || 0);
  if (!tot) return null;
  const ph = Math.round(m.nb_hausse / tot * 100);
  const t = ph >= 65 ? ["😄", "Très bonne humeur"] : ph >= 50 ? ["🙂", "Plutôt en hausse"] : ph >= 35 ? ["😕", "Plutôt en baisse"] : ["😟", "Journée difficile"];
  return { ph, emoji: t[0], texte: t[1] };
}
function jauge(ph) {
  // demi-cercle de 0 (tout baisse) à 100 (tout monte)
  const R = 80, cx = 100, cy = 96;
  const pt = (v) => { const a = Math.PI * (1 - v / 100); return [cx + R * Math.cos(a), cy - R * Math.sin(a)]; };
  const [x0, y0] = pt(0), [x1, y1] = pt(100);
  const graduations = [0, 25, 50, 75, 100].map((v) => { const a = Math.PI * (1 - v / 100); return `<line x1="${cx + 66 * Math.cos(a)}" y1="${cy - 66 * Math.sin(a)}" x2="${cx + 60 * Math.cos(a)}" y2="${cy - 60 * Math.sin(a)}" stroke="#555" stroke-width="2"/>`; }).join("");
  const angle = -90 + ph * 1.8;
  const anime = !jaugeAnimee; jaugeAnimee = true;
  return `<svg class="jauge ${anime ? "anime" : ""}" viewBox="0 0 200 112" aria-label="Humeur du marché : ${ph} sur 100">
    <defs><linearGradient id="jg" x1="0" x2="1"><stop offset="0" stop-color="#ff4d5e"/><stop offset=".5" stop-color="#ffb547"/><stop offset="1" stop-color="#6fe03f"/></linearGradient></defs>
    <path d="M${x0},${y0} A${R},${R} 0 0 1 ${x1},${y1}" fill="none" stroke="#222" stroke-width="16" stroke-linecap="round"/>
    <path class="jauge-arc" d="M${x0},${y0} A${R},${R} 0 0 1 ${x1},${y1}" fill="none" stroke="url(#jg)" stroke-width="16" stroke-linecap="round" pathLength="100"/>
    ${graduations}
    <g class="jauge-aiguille" style="--angle:${angle}deg"><line x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - 70}" stroke="#fff" stroke-width="3" stroke-linecap="round"/></g>
    <circle cx="${cx}" cy="${cy}" r="7" fill="#fff"/><circle cx="${cx}" cy="${cy}" r="3" fill="#0b0b0c"/>
  </svg>`;
}
function phraseDuJour(m, nbAchat, nbMouv) {
  const bouts = [];
  if (m?.cac?.var != null) bouts.push(`Le CAC 40 ${m.cac.var > 0.05 ? "monte" : m.cac.var < -0.05 ? "baisse" : "est stable"}${Math.abs(m.cac.var) > 0.05 ? " de " + nb(Math.abs(m.cac.var), 1) + " %" : ""}`);
  const h = humeurMarche(m);
  if (h) bouts.push(`${m.nb_hausse} actions sur ${m.nb_hausse + m.nb_baisse} sont en hausse`);
  bouts.push(nbAchat ? `le robot a repéré ${nbAchat} achat${nbAchat > 1 ? "s" : ""} possible${nbAchat > 1 ? "s" : ""}` : "aucun signal d'achat pour l'instant");
  let t = bouts.join(", ") + ".";
  if (nbMouv) t += ` ${nbMouv} gros mouvement${nbMouv > 1 ? "s" : ""} à surveiller.`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}
PAGES.accueil = () => {
  const m = D.marche;
  const auj = aujourdhui();
  const duJour = D.alertes.filter((a) => a.date === auj);
  const achats = duJour.filter((a) => a.type === "achat"), mouv = duJour.filter((a) => a.type === "mouvement");
  const h = humeurMarche(m);
  const heureP = Number(new Date().toLocaleString("fr-FR", { hour: "numeric", hour12: false, timeZone: "Europe/Paris" }));
  const prenom = (D.utilisateur?.displayName || "").split(" ")[0];
  const salut = (heureP < 18 ? "Bonjour" : "Bonsoir") + (prenom ? " " + esc(prenom) : "");
  let html = `<div class="cockpit-entete"><div><div class="etiquette">${esc(dateFr(auj))}</div><h1 class="titre-page">${salut} 👋</h1></div></div>`;

  // jauge + phrase du jour
  html += `<div class="carte cockpit-humeur">
    <div class="cockpit-jauge">${h ? jauge(h.ph) : jauge(50)}
      <div class="jauge-texte">${h ? `<div class="jauge-emoji">${h.emoji}</div><div class="nom">${h.texte}</div><div class="petit gris">${h.ph} % des actions montent</div>` : `<div class="petit gris">Humeur du marché : en attente du robot</div>`}</div></div>
    <div class="cockpit-phrase"><div class="etiquette">🤖 En une phrase</div><p>${esc(phraseDuJour(m, achats.length, mouv.length))}</p>
      ${D.etat?.brief && D.etat?.brief_date === auj ? `<div class="petit gris">☀️ Brief de 9 h : ${esc(D.etat.brief)}</div>` : ""}
      <div class="petit gris">Dernière analyse : ${ilYa(D.etat?.derniere)}</div></div>
  </div>`;

  // tuiles
  const tuile = (lien, ico, val, txt, classe = "") => `<a class="tuile ${classe}" href="${lien}"><div class="tuile-ico">${ico}</div><div class="tuile-val">${val}</div><div class="tuile-txt">${txt}</div></a>`;
  html += `<div class="tuiles">
    ${tuile("#alertes", "🟢", achats.length, achats.length > 1 ? "achats possibles" : "achat possible", achats.length ? "brille" : "")}
    ${tuile("#alertes", "🟡", mouv.length, mouv.length > 1 ? "gros mouvements" : "gros mouvement")}
    ${tuile("#marche", "📈", m?.cac ? `<span class="${coul(m.cac.var)}">${pct(m.cac.var, 1)}</span>` : "—", "CAC 40")}
  </div>`;

  // duel
  const moi = D.entrMoi, rob = D.entrRobot;
  if (moi || rob) {
    const vMoi = valeurPortefeuille(moi), vRob = valeurPortefeuille(rob);
    const gMoi = moi && vMoi != null ? vMoi - moi.capital : 0, gRob = rob && vRob != null ? vRob - rob.capital : 0;
    const total = Math.abs(gMoi) + Math.abs(gRob) || 1;
    const partMoi = Math.round(50 + (gMoi - gRob) / total * 50);
    html += `<a class="carte lien duel" href="#entrainement"><div class="ligne"><div class="etiquette">🥊 Toi contre le robot</div><span class="petit gris">Entraînement ›</span></div>
      <div class="ligne duel-noms"><span>🧑 Toi <b class="chiffre ${coul(gMoi)}">${signe(gMoi)}</b></span><span><b class="chiffre ${coul(gRob)}">${signe(gRob)}</b> Robot 🤖</span></div>
      <div class="duel-barre"><div style="width:${Math.max(4, Math.min(96, partMoi))}%"></div></div></a>`;
  }

  // dernières alertes
  const dernieres = D.alertes.slice(0, 3);
  html += `<div class="carte"><div class="ligne"><h3 style="margin:0">Dernières alertes</h3><a class="petit" href="#alertes">Tout voir ›</a></div>
    ${dernieres.length ? dernieres.map((a) => `<div class="liste-ligne" data-action="ouvrir" data-v="#fiche/${esc(a.sym)}"><div><div class="nom">${a.type === "achat" ? (a.attention ? "⚠️" : "🟢") : "🟡"} ${esc(a.nom)}</div><div class="petit gris">${esc(dateFr(a.date))} · ${heure(a.ts)}</div></div><span class="chiffre ${coul(a.var)}">${pct(a.var)}</span></div>`).join("") : '<div class="vide petit">Pas encore d\'alerte.</div>'}</div>`;
  return html;
};

// ================================================================ PAGE : Alertes
PAGES.alertes = () => {
  const f = etatUI.filtre;
  const liste = D.alertes.filter((a) => f === "tout" || a.type === f);
  const nbAchat = D.alertes.filter((a) => a.type === "achat" && a.date === aujourdhui()).length;
  let html = `<h1 class="titre-page">Alertes</h1>
    <p class="sous-titre">${nbAchat ? `<b class="lime">${nbAchat} achat${nbAchat > 1 ? "s" : ""} possible${nbAchat > 1 ? "s" : ""} aujourd'hui.</b> ` : ""}Le robot regarde toutes les 30 minutes pendant la séance. Dernière analyse : ${ilYa(D.etat?.derniere)}.</p>
    <div class="btn-groupe" style="margin-bottom:14px">
      ${[["tout", "Toutes"], ["achat", "🟢 Achats"], ["mouvement", "🟡 Gros mouvements"]].map(([k, t]) => `<button class="btn btn-petit ${f === k ? "actif" : ""}" data-action="filtre-alertes" data-v="${k}">${t}</button>`).join("")}
    </div>`;
  if (!D.alertes.length) {
    return html + `<div class="carte vide">Pas encore d'alerte.<br>Le robot n'a peut-être pas encore tourné : il démarre pendant la prochaine séance de bourse (lundi au vendredi, 9 h – 17 h 30).</div>`;
  }
  if (!liste.length) return html + `<div class="carte vide">Aucune alerte de ce type.</div>`;
  let jour = null;
  for (const a of liste) {
    if (a.date !== jour) { jour = a.date; html += `<div class="etiquette" style="margin:18px 0 8px">${esc(dateFr(jour))}</div>`; }
    html += carteAlerte(a);
  }
  return html;
};
function carteAlerte(a) {
  const d = a.devise || dev(a.sym);
  const ouvert = etatUI.explique.has(cleAlerte(a));
  if (a.type === "achat") {
    const classe = a.attention ? "attention" : "achat";
    return `<div class="carte ${classe}">
      <div class="ligne"><div><span class="pastille ${a.attention ? "rouge" : "vert"}">${a.attention ? "⚠️ ATTENTION" : "🟢 ACHAT POSSIBLE"}</span> <span class="petit gris">${heure(a.ts)}</span></div>
        <span class="chiffre ${coul(a.var)}">${pct(a.var)}</span></div>
      <div class="ligne" style="margin-top:8px"><div class="nom" style="font-size:18px">${esc(a.nom)} <span class="petit gris">${esc(a.sym)}</span></div><div class="gros-chiffre" style="font-size:22px">${nb(a.prix)} ${d}</div></div>
      ${miniGraph(a)}
      ${a.attention ? `<p class="rouge" style="margin:8px 0"><b>Grosse chute aujourd'hui.</b> C'est souvent une mauvaise nouvelle : vérifie l'actualité avant d'acheter.</p>` : ""}
      <div class="separateur"></div>
      <div class="ligne"><span class="gris">Combien</span><span class="chiffre">${nb(reglages().mise, 0)} € · ${nb(reglages().mise / a.prix, 3)} action${reglages().mise / a.prix >= 2 ? "s" : ""}</span></div>
      <div class="ligne"><span class="gris">Vendre quand le prix remonte à</span><span class="chiffre lime">${nb(a.sma)} ${d}</span></div>
      <div class="ligne"><span class="gris">Stop-loss (−8 %)</span><span class="chiffre rouge">${nb(a.stop)} ${d}</span></div>
      <div class="ligne"><span class="gris">Stop suiveur</span><span class="chiffre">−15 % depuis le plus haut</span></div>
      <div class="btn-groupe" style="margin-top:12px">
        <button class="btn btn-petit btn-explique ${ouvert ? "actif" : ""}" data-action="explique" data-v="${esc(cleAlerte(a))}">💡 Explique-moi</button>
        <button class="btn btn-petit" data-action="ouvrir" data-v="#fiche/${esc(a.sym)}">📈 Voir la fiche</button>
        <button class="btn btn-petit btn-lime" data-action="acheter" data-v="${esc(a.sym)}" data-n="${esc(a.nom)}" data-pourquoi="Alerte d'achat du ${esc(dateFr(a.date).toLowerCase())}">🛒 Je l'aurais acheté</button>
      </div>${ouvert ? bulleExplication(a) : ""}</div>`;
  }
  return `<div class="carte mouvement lien" data-action="ouvrir" data-v="#fiche/${esc(a.sym)}">
    <div class="ligne"><div><span class="pastille orange">🟡 GROS MOUVEMENT</span> <span class="petit gris">${heure(a.ts)}</span></div><span class="chiffre ${coul(a.var)}">${pct(a.var)}</span></div>
    <div class="ligne" style="margin-top:8px"><div class="nom" style="font-size:17px">${esc(a.nom)} <span class="petit gris">${esc(a.sym)}</span></div><div class="chiffre">${nb(a.prix)} ${d}</div></div>
    ${miniGraph(a)}
    <p class="texte-aide" style="margin:8px 0 0">Pas un signal d'achat. Regarde l'actualité : résultats, contrat, rachat…</p>
    <div class="btn-groupe" style="margin-top:10px"><button class="btn btn-petit btn-explique ${ouvert ? "actif" : ""}" data-action="explique" data-v="${esc(cleAlerte(a))}">💡 Explique-moi</button></div>
    ${ouvert ? bulleExplication(a) : ""}</div>`;
}

// ---------------------------------------------------------------- mode « explique-moi »
const SEUIL_MOUVEMENT = 5, SEUIL_CHUTE = 10;
const cleAlerte = (a) => a.id || `${a.date}_${a.sym}_${a.type}`;
function explication(a) {
  const d = a.devise || dev(a.sym);
  if (a.type !== "achat") {
    const sens = a.var > 0 ? "monté" : "baissé";
    return {
      phrase: `${a.nom} a ${sens} de ${nb(Math.abs(a.var), 1)} % aujourd'hui, alors que le robot ne prévient qu'à partir de ${SEUIL_MOUVEMENT} % : c'est un mouvement inhabituel, souvent causé par une nouvelle.`,
      points: [
        ["📰", "Un tel écart vient presque toujours d'une actualité : résultats, contrat, rachat, avertissement…"],
        ["🚫", "Ce n'est <b>pas</b> un signal d'achat : ta stratégie ne s'en sert pas pour acheter."],
        ["👀", a.var > 0 ? "Après une forte hausse, le prix peut redescendre un peu quand des gens empochent leur gain." : "Après une forte baisse, attends de comprendre pourquoi avant de toucher à l'action."],
      ],
    };
  }
  const sousBande = a.bas ? (a.bas - a.prix) / a.bas * 100 : null;
  const potentiel = a.sma ? (a.sma - a.prix) / a.prix * 100 : null;
  let phrase = `Le prix (${nb(a.prix)} ${d}) est passé sous la bande basse${a.bas ? ` (${nb(a.bas)} ${d})` : ""} : il est descendu plus bas que d'habitude sur 20 jours, et ta stratégie parie qu'il va remonter vers sa moyenne${a.sma ? ` (${nb(a.sma)} ${d})` : ""}.`;
  const points = [];
  if (sousBande != null) points.push(["📉", `Il est ${nb(Math.max(0, sousBande), 1)} % sous la bande basse. Plus il est loin, plus la baisse est « exagérée » par rapport aux 20 derniers jours.`]);
  if (a.rsi != null) points.push(["🧊", a.rsi < 30 ? `RSI ${nb(a.rsi, 0)} : l'action a été <b>beaucoup vendue</b> ces derniers jours. C'est souvent un excès qui se corrige.` : `RSI ${nb(a.rsi, 0)} : la baisse reste modérée, l'action n'est pas encore en « survente » (sous 30).`]);
  if (potentiel != null) points.push(["🎯", `Si le prix remonte à sa moyenne, ça ferait environ <b class="lime">+${nb(Math.max(0, potentiel), 1)} %</b>. Si ça tourne mal, le stop-loss coupe la perte à <b class="rouge">−8 %</b>.`]);
  if (a.attention) {
    phrase += ` Attention : il a chuté de ${nb(Math.abs(a.var), 1)} % en un jour, ce qui cache souvent une mauvaise nouvelle.`;
    points.push(["⚠️", `Une chute de plus de ${SEUIL_CHUTE} % en un jour n'est pas une simple baisse « normale » : la baisse peut continuer. Lis l'actualité d'abord.`]);
  }
  return { phrase, points };
}
function bulleExplication(a) {
  const e = explication(a);
  return `<div class="explique"><div class="explique-tete">🤖 Pourquoi le robot a réagi</div><p>${esc(e.phrase)}</p>
    <button class="btn btn-petit" data-action="explique-plus" data-v="${esc(cleAlerte(a))}">En savoir plus ›</button></div>`;
}
function fenetreExplication(cle) {
  const a = D.alertes.find((x) => cleAlerte(x) === cle);
  if (!a) return;
  const e = explication(a);
  ouvrirFenetre(`<h3>💡 ${esc(a.nom)} : pourquoi cette alerte ?</h3>
    <p class="explique-phrase">${esc(e.phrase)}</p>
    ${e.points.map(([i, t]) => `<div class="explique-point"><span>${i}</span><div>${t}</div></div>`).join("")}
    ${a.type === "achat" ? `<details class="glossaire"><summary>📖 C'est quoi la « bande basse » ?</summary><p>Le robot calcule le prix moyen des 20 derniers jours, puis une zone autour de ce prix moyen (les « bandes de Bollinger »). Le prix reste dans cette zone environ 95 % du temps. Quand il passe <b>en dessous</b>, il est anormalement bas : ta stratégie achète à ce moment-là et revend quand il revient à la moyenne.</p></details>` : ""}
    <p class="petit gris">Ce n'est pas un conseil : c'est l'application de ta stratégie. C'est toi qui décides.</p>
    <div class="btn-groupe"><button class="btn btn-lime" data-fermer>J'ai compris</button></div>`);
}

// ================================================================ PAGE : Marché du jour
PAGES.marche = () => {
  const m = D.marche;
  let html = `<h1 class="titre-page">Marché du jour</h1><p class="sous-titre">Bourse de Paris · mis à jour ${ilYa(m?.maj)} · cours avec ~15 min de retard</p>`;
  if (!m) return html + `<div class="carte vide">Pas encore de données. Le robot les ajoutera à son prochain passage pendant la séance.</div>`;
  const c = m.cac;
  if (c) {
    html += `<div class="carte"><div class="ligne"><div><div class="etiquette">CAC 40</div><div class="gros-chiffre">${nb(c.prix, 0)} <span class="petit gris">pts</span></div></div>
      <div class="gros-chiffre ${coul(c.var)}" style="font-size:24px">${pct(c.var, 2)}</div></div>
      <div class="graph" id="graph-cac" style="height:200px"></div></div>`;
    apresRendu.push(() => {
      const pts = c.points || [];
      if (pts.length > 1) dessinerGraph($("#graph-cac"), pts.map((p) => new Date(p[0] * 1000).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" })), pts.map((p) => p[1]), { reference: c.veille, unite: " pts", dec: 0 });
      else $("#graph-cac").innerHTML = `<div class="vide petit">La courbe de la journée apparaîtra après l'ouverture (9 h).</div>`;
    });
  }
  const tot = (m.nb_hausse || 0) + (m.nb_baisse || 0);
  if (tot) {
    const ph = Math.round(m.nb_hausse / tot * 100);
    const humeur = ph >= 65 ? "😄 Très bonne humeur" : ph >= 50 ? "🙂 Plutôt en hausse" : ph >= 35 ? "😕 Plutôt en baisse" : "😟 Journée difficile";
    html += `<div class="carte"><h3>Humeur du marché : ${humeur}</h3>
      <div class="humeur"><div class="h" style="width:${ph}%"></div><div class="b" style="width:${100 - ph}%"></div></div>
      <div class="ligne petit"><span class="lime">${m.nb_hausse} en hausse</span><span class="rouge">${m.nb_baisse} en baisse</span></div></div>`;
  }
  const bloc = (titre, l) => `<div class="carte"><h3>${titre}</h3>${(l || []).map((x) => `<div class="liste-ligne" data-action="ouvrir" data-v="#fiche/${esc(x.sym)}"><div><div class="nom">${esc(x.nom)}</div><div class="petit gris">${nb(x.prix)} €</div></div><span class="chiffre ${coul(x.var)}">${pct(x.var)}</span></div>`).join("") || '<div class="vide petit">—</div>'}</div>`;
  html += `<div class="grille-2">${bloc("🚀 Plus fortes hausses", m.hausses)}${bloc("📉 Plus fortes baisses", m.baisses)}</div>`;
  return html;
};

// ================================================================ PAGE : Entreprises suivies
PAGES.suivies = () => {
  const fav = D.moi.favoris || [];
  let html = `<h1 class="titre-page">Entreprises suivies</h1><p class="sous-titre">Le robot les surveille en plus de sa liste et te prévient s'il y a un signal.</p>
    <div class="carte"><label class="etiquette" for="recherche-suivies">Ajouter une entreprise</label>
      <input id="recherche-suivies" class="champ" placeholder="Nom ou symbole (ex. Airbus, MC.PA)" autocomplete="off" value="${esc(etatUI["recherche-suivies"] || "")}">
      <div id="recherche-suivies-res" class="resultats">${resultatsRecherche(etatUI["recherche-suivies"] || "", "suivre")}</div>
      <details style="margin-top:10px"><summary class="petit gris">Elle n'est pas dans la liste ?</summary>
        <p class="texte-aide">Tape son symbole Yahoo Finance (ex. <span class="mono">ALCJ.PA</span> pour une action de Paris). Le robot l'ajoutera à son prochain passage.</p>
        <div class="btn-groupe"><input id="symbole-perso" class="champ" style="flex:1;min-width:140px" placeholder="Symbole" autocapitalize="characters" autocomplete="off">
        <input id="nom-perso" class="champ" style="flex:1;min-width:140px" placeholder="Nom (facultatif)" autocomplete="off">
        <button class="btn" data-action="ajouter-symbole">Ajouter</button></div>
      </details></div>`;
  if (!fav.length) return html + `<div class="carte vide">Tu ne suis encore aucune entreprise. Cherche-en une ci-dessus.</div>`;
  html += `<div class="carte">` + fav.map((f) => {
    const c = D.cours[f.s];
    let etat = '<span class="petit gris">en attente du robot…</span>';
    if (c?.erreur) etat = '<span class="petit rouge">symbole introuvable</span>';
    else if (c?.prix != null) {
      const sig = c.bas && c.prix < c.bas ? '<span class="pastille vert">🟢 signal</span>' : c.rsi != null && c.rsi < 30 ? '<span class="pastille orange">survente</span>' : "";
      etat = `${sig} <span class="chiffre">${nb(c.prix)} ${c.devise || dev(f.s)}</span> <span class="chiffre ${coul(c.var)}">${pct(c.var)}</span>`;
    }
    return `<div class="liste-ligne" data-action="ouvrir" data-v="#fiche/${esc(f.s)}"><div><div class="nom">${esc(f.n)}</div><div class="petit gris">${esc(f.s)}</div></div><div style="text-align:right">${etat}</div></div>`;
  }).join("") + `</div>`;
  return html;
};
async function basculerFavori(sym, nom) {
  const fav = [...(D.moi.favoris || [])];
  const i = fav.findIndex((f) => f.s === sym);
  if (i >= 0) { fav.splice(i, 1); toast(`☆ ${esc(nom)} n'est plus suivie`); }
  else { fav.push({ s: sym, n: nom || sym }); suivreCours(sym); toast(`★ ${esc(nom)} ajoutée aux suivies`); }
  await sauverMoi({ favoris: fav });
}
async function ajouterSymbole() {
  const s = ($("#symbole-perso").value || "").trim().toUpperCase();
  if (!/^[A-Z0-9.\-^=]{1,15}$/.test(s)) { toast("Symbole invalide."); return; }
  if ((D.moi.favoris || []).some((f) => f.s === s)) { toast("Déjà suivie."); return; }
  await basculerFavori(s, ($("#nom-perso").value || "").trim() || s);
}

// ================================================================ PAGE : Fiche entreprise
PAGES.fiche = (sym) => {
  suivreCours(sym);
  const c = D.cours[sym];
  const nomU = D.univers.find((x) => x.s === sym)?.n || (D.moi.favoris || []).find((f) => f.s === sym)?.n || sym;
  const nom = c?.nom || nomU;
  const suivie = (D.moi.favoris || []).some((f) => f.s === sym);
  let html = `<p><a href="javascript:history.back()">‹ Retour</a></p><h1 class="titre-page">${esc(nom)}</h1><p class="sous-titre">${esc(sym)}${c?.groupe ? " · " + esc(c.groupe) : ""}${c?.maj ? " · mis à jour " + ilYa(c.maj) : ""}</p>
    <div class="btn-groupe" style="margin-bottom:14px">
      <button class="btn ${suivie ? "actif" : ""}" data-action="suivre" data-v="${esc(sym)}" data-n="${esc(nom)}">${suivie ? "★ Suivie" : "☆ Suivre"}</button>
      <button class="btn btn-lime" data-action="acheter" data-v="${esc(sym)}" data-n="${esc(nom)}">🛒 Acheter en fictif</button>
    </div>`;
  if (!c) return html + `<div class="carte vide">Chargement…</div>`;
  if (c.manquant || c.erreur || c.prix == null) return html + `<div class="carte vide">Pas encore de données pour cette action.<br>Le robot les ajoutera à son prochain passage si tu la suis.</div>`;
  const d = c.devise || dev(sym);
  html += `<div class="carte"><div class="ligne"><div class="gros-chiffre">${nb(c.prix)} ${d}</div><div class="gros-chiffre ${coul(c.var)}" style="font-size:22px">${pct(c.var)}</div></div>
    <div class="btn-groupe" style="margin:12px 0">${[[65, "3 mois"], [130, "6 mois"], [260, "1 an"]].map(([n, t]) => `<button class="btn btn-petit ${etatUI.periode === n ? "actif" : ""}" data-action="periode" data-v="${n}">${t}</button>`).join("")}</div>
    <div class="graph" id="graph-fiche"></div>
    <div class="legende"><span><i style="background:var(--lime)"></i>Prix</span><span><i style="background:#fff"></i>Moyenne 20 j</span><span><i style="background:#555"></i>Bandes Bollinger</span></div></div>`;
  apresRendu.push(() => {
    const n = etatUI.periode;
    const closes = c.closes || [], dates = c.dates || [];
    const bandes = bollingerSerie(closes);
    const deb = Math.max(0, closes.length - n);
    dessinerGraph($("#graph-fiche"), dates.slice(deb).map((x) => new Date(x + "T12:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" })), closes.slice(deb), {
      moyenne: bandes.m.slice(deb), haut: bandes.h.slice(deb), bas: bandes.b.slice(deb), unite: " " + d,
    });
  });
  // explications simples
  const lignes = [];
  if (c.bas != null) {
    if (c.prix < c.bas) lignes.push(["🟢", "Le prix est <b>sous la bande basse</b> : c'est le signal d'achat de ta stratégie.", "vert"]);
    else if (c.prix < c.sma20) lignes.push(["➘", `Le prix est sous sa moyenne 20 jours (${nb(c.sma20)} ${d}), mais pas encore sous la bande basse (${nb(c.bas)} ${d}).`, "gris"]);
    else lignes.push(["➚", `Le prix est au-dessus de sa moyenne 20 jours (${nb(c.sma20)} ${d}) : pas de signal d'achat.`, "gris"]);
  }
  if (c.rsi != null) {
    const z = c.rsi < 30 ? "survente : l'action a été beaucoup vendue" : c.rsi > 70 ? "surachat : elle a beaucoup monté, elle peut souffler" : "zone normale";
    lignes.push(["🧊", `RSI ${nb(c.rsi, 0)} : ${z}.`, c.rsi < 30 ? "orange" : "gris"]);
  }
  if (c.mm200 != null) lignes.push([c.prix > c.mm200 ? "📈" : "🔻", c.prix > c.mm200 ? "Tendance de fond <b>haussière</b> (au-dessus de la moyenne 200 jours)." : "Tendance de fond <b>baissière</b> (sous la moyenne 200 jours) : prudence.", ""]);
  html += `<div class="carte"><h3>Ce que disent les indicateurs</h3>${lignes.map(([i, t]) => `<p style="margin:8px 0">${i} ${t}</p>`).join("")}<p class="petit gris">Ce n'est pas un conseil : c'est l'application de ta stratégie. C'est toi qui décides.</p></div>`;
  return html;
};
function bollingerSerie(cl, n = 20, k = 2) {
  const m = [], h = [], b = [];
  for (let i = 0; i < cl.length; i++) {
    if (i < n - 1) { m.push(null); h.push(null); b.push(null); continue; }
    const w = cl.slice(i - n + 1, i + 1);
    const moy = w.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(w.reduce((s, x) => s + (x - moy) ** 2, 0) / n);
    m.push(moy); h.push(moy + k * sd); b.push(moy - k * sd);
  }
  return { m, h, b };
}

// ---------------------------------------------------------------- mise à jour automatique
// L'iPhone garde l'ancienne version en mémoire quelques minutes. On regarde s'il y a plus récent
// à chaque ouverture de l'appli, et on recharge tout seul si c'est le cas.
async function verifierMiseAJour() {
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    const { version } = await r.json();
    if (version > VERSION_APPLI && sessionStorage.getItem("maj-tentee") !== String(version)) {
      sessionStorage.setItem("maj-tentee", String(version));
      location.replace(location.pathname + "?v=" + version + location.hash);
    }
  } catch {}
}
verifierMiseAJour();
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") verifierMiseAJour(); });

// ---------------------------------------------------------------- hauteur des barres (iPhone : Dynamic Island, barre d'accueil)
(function mesurerBarres() {
  const maj = () => {
    const e = document.querySelector(".entete"), m = document.querySelector("#menu");
    if (e) document.documentElement.style.setProperty("--h-entete", e.offsetHeight + "px");
    if (m) document.documentElement.style.setProperty("--h-menu", (getComputedStyle(m).position === "fixed" ? m.offsetHeight : 0) + "px");
  };
  new ResizeObserver(maj).observe(document.querySelector(".entete"));
  new ResizeObserver(maj).observe(document.querySelector("#menu"));
  addEventListener("resize", maj);
  addEventListener("orientationchange", () => setTimeout(maj, 300));
  maj();
})();

// ---------------------------------------------------------------- animations et retours au toucher
// Vibration légère. Android : navigator.vibrate. iPhone (iOS 18+) : Safari fait vibrer quand on touche un interrupteur.
const haptique = (() => {
  let label = null;
  return (force = "leger") => {
    try {
      if (navigator.vibrate) { navigator.vibrate(force === "fort" ? [12, 40, 18] : 10); return; }
      if (!label) {
        label = document.createElement("label");
        label.style.cssText = "position:fixed;left:-99px;top:0;width:1px;height:1px;overflow:hidden;opacity:0";
        label.setAttribute("aria-hidden", "true");
        const i = document.createElement("input");
        i.type = "checkbox"; i.setAttribute("switch", ""); i.tabIndex = -1;
        label.appendChild(i);
        document.body.appendChild(label);
      }
      label.click();
      if (force === "fort") setTimeout(() => label.click(), 90);
    } catch {}
  };
})();
// Les gros chiffres « comptent » jusqu'à leur valeur quand on arrive sur une page
function compterChiffres(racine) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  racine.querySelectorAll(".tuile-val, .gros-chiffre, .niveau-carte .chiffre").forEach((el) => {
    const n = el.firstChild;
    if (!n || n.nodeType !== 3) return;
    const texte = n.textContent, m = texte.match(/^([+−-]?)([\d\s\u202f]+(?:,\d+)?)/);
    if (!m) return;
    const fin = Number(m[2].replace(/[\s\u202f]/g, "").replace(",", "."));
    if (!(fin > 0)) return;
    const dec = (m[2].split(",")[1] || "").length, reste = texte.slice(m[0].length), debut = performance.now(), duree = 700;
    const pas = (t) => {
      const k = Math.min(1, (t - debut) / duree), e = 1 - Math.pow(1 - k, 3);
      if (!n.isConnected) return;
      n.textContent = m[1] + nb(fin * e, dec) + reste;
      if (k < 1) requestAnimationFrame(pas); else n.textContent = texte;
    };
    requestAnimationFrame(pas);
  });
}
// Tirer vers le bas pour rafraîchir (sur l'iPhone)
(function tirerPourRafraichir() {
  const zone = $("#contenu"), ind = $("#tirer"), SEUIL = 70;
  let y0 = null, dy = 0;
  zone.addEventListener("touchstart", (e) => {
    if (zone.scrollTop > 0 || e.touches.length > 1) { y0 = null; return; }
    y0 = e.touches[0].clientY; dy = 0;
    ind.style.top = (document.querySelector(".entete").getBoundingClientRect().bottom) + "px";
  }, { passive: true });
  zone.addEventListener("touchmove", (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    if (dy <= 0) return;
    const d = Math.min(dy * 0.5, SEUIL + 20);
    ind.classList.add("visible");
    ind.classList.toggle("pret", dy * 0.5 >= SEUIL);
    ind.style.transform = `translate(-50%, ${d}px)`;
    ind.firstElementChild.style.transform = `rotate(${dy * 1.5}deg)`;
    if (dy * 0.5 >= SEUIL && !ind.dataset.vibre) { haptique(); ind.dataset.vibre = "1"; }
  }, { passive: true });
  zone.addEventListener("touchend", () => {
    if (y0 == null) return;
    const ok = dy * 0.5 >= SEUIL;
    y0 = null; delete ind.dataset.vibre;
    if (!ok) { ind.classList.remove("visible", "pret"); ind.style.transform = ""; ind.firstElementChild.style.transform = ""; return; }
    ind.classList.add("tourne");
    ind.style.transform = `translate(-50%, ${SEUIL}px)`;
    setTimeout(() => {
      dejaAnimees.clear(); jaugeAnimee = false; dernierePage = null;
      etatBourse(); rendre();
      ind.classList.remove("visible", "pret", "tourne"); ind.style.transform = ""; ind.firstElementChild.style.transform = "";
      toast(`✅ À jour · analyse ${ilYa(D.etat?.derniere)}`, 2200);
    }, 700);
  });
})();

// ---------------------------------------------------------------- thèmes de couleurs et d'animations
const THEMES = [
  ["lime", "Lime", "#6fe03f", "⚡"], ["bleu", "Bleu", "#3fa9ff", "🌊"], ["rouge", "Rouge", "#ff4d6d", "🔥"],
  ["jaune", "Jaune", "#ffd23f", "☀️"], ["orange", "Orange", "#ff8a3d", "🍊"], ["violet", "Violet", "#a77bff", "🔮"],
  ["neon", "Néon", "#22f0e0", "🌃"], ["neige", "Neige", "#9fdcff", "❄️"], ["noel", "Noël", "#ff3b4e", "🎄"],
];
function themeActuel() { return localStorage.getItem("bipbourse-theme") || "lime"; }
function animationsTheme() { return localStorage.getItem("bipbourse-decor") !== "non"; }
function appliquerTheme(nom, depuisServeur = false) {
  if (!THEMES.some((t) => t[0] === nom)) nom = "lime";
  const avant = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = nom;
  localStorage.setItem("bipbourse-theme", nom);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue("--barre").trim() || "#070708";
  if (avant !== nom || !document.getElementById("decor")) dessinerDecor();
  if (!depuisServeur && D.utilisateur && D.moi.theme !== nom) sauverMoi({ theme: nom }).catch(() => {});
}
function dessinerDecor() {
  document.getElementById("decor")?.remove();
  const nom = themeActuel();
  if (!animationsTheme() || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const d = document.createElement("div");
  d.id = "decor";
  d.setAttribute("aria-hidden", "true");
  let h = "";
  const r = (a, b) => a + Math.random() * (b - a);
  if (nom === "neige" || nom === "noel") {
    const n = nom === "neige" ? 40 : 24;
    for (let i = 0; i < n; i++) h += `<span class="flocon" style="left:${r(0, 100)}%;font-size:${r(8, 18)}px;animation-duration:${r(8, 18)}s;animation-delay:-${r(0, 18)}s;--vent:${r(-40, 60)}px;opacity:${r(.35, .9)}">${Math.random() < .5 ? "❄" : "•"}</span>`;
  }
  if (nom === "noel") h += `<div class="guirlande">${"<i></i>".repeat(Math.round(innerWidth / 34))}</div>`;
  if (nom === "neon") for (let i = 0; i < 6; i++) h += `<span class="bulle-neon" style="left:${r(0, 90)}%;width:${r(120, 220)}px;height:${r(120, 220)}px;background:${i % 2 ? "#ff3df2" : "#22f0e0"};animation-duration:${r(18, 30)}s;animation-delay:-${r(0, 30)}s"></span>`;
  if (nom === "violet" || nom === "bleu") for (let i = 0; i < 30; i++) h += `<span class="etoile" style="left:${r(0, 100)}%;top:${r(0, 100)}%;animation-delay:-${r(0, 3)}s;animation-duration:${r(2, 5)}s"></span>`;
  if (!h) return;
  d.innerHTML = h;
  document.body.appendChild(d);
}
function carteThemes() {
  const t = themeActuel();
  return `<div class="carte"><h3>🎨 Thème</h3><p class="texte-aide" style="margin-top:0">Change les couleurs et les animations de l'appli. Les hausses restent en vert et les baisses en rouge, quel que soit le thème.</p>
    <div class="themes">${THEMES.map(([k, nom, coul, ico]) => `<button class="theme-choix ${t === k ? "actif" : ""}" data-action="theme" data-v="${k}"><div class="theme-pastille" style="background:radial-gradient(circle at 35% 30%, ${coul}, ${coul}55 70%);box-shadow:0 0 12px ${coul}88">${ico}</div><div class="theme-nom">${nom}</div></button>`).join("")}</div>
    <label class="interrupteur" style="margin-top:8px"><span>✨ Animations du thème (neige, guirlande, étoiles…)</span><input type="checkbox" data-decor="1" ${animationsTheme() ? "checked" : ""}></label></div>`;
}

// ---------------------------------------------------------------- mini-graphique des cartes d'alerte
const dejaAnimees = new Set();
function miniGraph(a) {
  const cl = (a.mini && a.mini.length >= 22) ? a.mini : (D.cours[a.sym]?.closes || []).slice(-40);
  if (cl.length < 22) return "";
  const bandes = bollingerSerie(cl);
  const N = 20, deb = cl.length - N;
  const v = cl.slice(deb), bas = bandes.b.slice(deb), haut = bandes.h.slice(deb);
  const W = 320, H = 70, m = 6;
  const tous = [...v, ...bas, ...haut].filter((x) => x != null);
  let min = Math.min(...tous), max = Math.max(...tous);
  if (min === max) { min -= 1; max += 1; }
  const X = (i) => m + i / (N - 1) * (W - 2 * m), Y = (x) => m + (1 - (x - min) / (max - min)) * (H - 2 * m);
  const pts = (arr) => arr.map((x, i) => `${X(i).toFixed(1)},${Y(x).toFixed(1)}`);
  const pPrix = pts(v), pBas = pts(bas), pHaut = pts(haut);
  const sous = v[N - 1] < bas[N - 1];
  // animation seulement la première fois qu'on voit la carte (sinon elle rejouerait à chaque mise à jour)
  const cle = a.id || a.sym + a.date + a.type;
  const anime = !dejaAnimees.has(cle);
  dejaAnimees.add(cle);
  const uid = "mg" + Math.random().toString(36).slice(2, 8);
  return `<div class="mini-graph ${anime ? "anime" : ""}" title="Les 20 derniers jours">
    <svg viewBox="0 0 ${W} ${H}" aria-hidden="true">
      <defs><linearGradient id="${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--lime)" stop-opacity=".28"/><stop offset="1" style="stop-color:var(--lime)" stop-opacity="0"/></linearGradient></defs>
      <path d="M${pHaut.join("L")}L${[...pBas].reverse().join("L")}Z" fill="#fff" fill-opacity=".04"/>
      <path class="mg-zone" d="M${pBas.join("L")}L${X(N - 1)},${H}L${X(0)},${H}Z" fill="url(#${uid})"/>
      <path class="mg-bas" d="M${pBas.join("L")}" pathLength="100"/>
      <path class="mg-prix" d="M${pPrix.join("L")}" pathLength="100"/>
      <circle class="mg-point ${sous ? "sous" : ""}" cx="${X(N - 1)}" cy="${Y(v[N - 1])}" r="4"/>
    </svg>
    <div class="mg-legende"><span><i class="l-prix"></i>Prix (20 j)</span><span><i class="l-bas"></i>Bande basse${sous ? " · <b class=\"lime\">prix en dessous</b>" : ""}</span></div>
  </div>`;
}

// ---------------------------------------------------------------- graphique SVG (avec survol / doigt)
function dessinerGraph(el, etiquettes, valeurs, o = {}) {
  if (!el) return;
  const W = el.clientWidth || 600, H = el.clientHeight || 260, pg = 6, pd = 64, ph = 10, pb = 22;
  const tous = [...valeurs, ...(o.haut || []), ...(o.bas || []), o.reference].filter((x) => x != null);
  let min = Math.min(...tous), max = Math.max(...tous);
  if (min === max) { min -= 1; max += 1; }
  const marge = (max - min) * 0.06; min -= marge; max += marge;
  const n = valeurs.length;
  const X = (i) => pg + (i / Math.max(1, n - 1)) * (W - pg - pd);
  const Y = (v) => ph + (1 - (v - min) / (max - min)) * (H - ph - pb);
  const chemin = (arr) => arr.map((v, i) => v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean).map((p, i) => (i ? "L" : "M") + p).join("");
  const dec = o.dec ?? 2;
  let s = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="gl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--lime)" stop-opacity=".35"/><stop offset="1" style="stop-color:var(--lime)" stop-opacity="0"/></linearGradient></defs>`;
  for (let k = 0; k <= 4; k++) {
    const v = min + (max - min) * k / 4, y = Y(v);
    s += `<line x1="${pg}" x2="${W - pd}" y1="${y}" y2="${y}" stroke="#222" stroke-width="1"/><text x="${W - pd + 6}" y="${y + 4}" fill="#9c9ca5" font-size="11" font-family="Menlo,monospace">${nb(v, dec)}</text>`;
  }
  if (o.haut && o.bas) {
    const zone = o.haut.map((v, i) => v == null ? null : [X(i), Y(v)]).filter(Boolean);
    const zoneB = o.bas.map((v, i) => v == null ? null : [X(i), Y(v)]).filter(Boolean).reverse();
    if (zone.length) s += `<path d="M${zone.map((p) => p.join(",")).join("L")}L${zoneB.map((p) => p.join(",")).join("L")}Z" fill="#ffffff" fill-opacity=".05"/>`;
    s += `<path d="${chemin(o.haut)}" fill="none" stroke="#555" stroke-width="1"/><path d="${chemin(o.bas)}" fill="none" stroke="#555" stroke-width="1"/>`;
  }
  if (o.reference != null) s += `<line x1="${pg}" x2="${W - pd}" y1="${Y(o.reference)}" y2="${Y(o.reference)}" stroke="#9c9ca5" stroke-dasharray="4 4"/>`;
  if (o.moyenne) s += `<path d="${chemin(o.moyenne)}" fill="none" stroke="#fff" stroke-width="1.4" stroke-dasharray="5 4"/>`;
  const ligne = chemin(valeurs);
  s += `<path d="${ligne}L${X(n - 1)},${H - pb}L${X(0)},${H - pb}Z" fill="url(#gl)"/><path d="${ligne}" fill="none" style="stroke:var(--lime)" stroke-width="2.2" stroke-linejoin="round"/>`;
  s += `<circle cx="${X(n - 1)}" cy="${Y(valeurs[n - 1])}" r="4.5" style="fill:var(--lime)" stroke="#fff" stroke-width="1.5"/>`;
  [0, Math.floor(n / 2), n - 1].forEach((i) => { s += `<text x="${Math.min(Math.max(X(i), 20), W - pd - 20)}" y="${H - 5}" fill="#9c9ca5" font-size="11" text-anchor="middle">${esc(etiquettes[i] || "")}</text>`; });
  s += `<line id="curseur" x1="0" x2="0" y1="${ph}" y2="${H - pb}" stroke="#fff" stroke-opacity=".4" visibility="hidden"/></svg><div class="bulle cache"></div>`;
  el.innerHTML = s;
  const bulle = el.querySelector(".bulle"), cur = el.querySelector("#curseur");
  const montrer = (clientX) => {
    const r = el.getBoundingClientRect();
    const x = (clientX - r.left) / r.width * W;
    const i = Math.max(0, Math.min(n - 1, Math.round((x - pg) / (W - pg - pd) * (n - 1))));
    cur.setAttribute("x1", X(i)); cur.setAttribute("x2", X(i)); cur.setAttribute("visibility", "visible");
    bulle.innerHTML = `${esc(etiquettes[i] || "")} · <b>${nb(valeurs[i], dec)}${esc(o.unite || "")}</b>`;
    bulle.style.left = Math.min(Math.max(X(i) / W * r.width, 70), r.width - 70) + "px";
    bulle.style.top = Y(valeurs[i]) / H * r.height + "px";
    bulle.classList.remove("cache");
  };
  const cacher = () => { bulle.classList.add("cache"); cur.setAttribute("visibility", "hidden"); };
  el.addEventListener("mousemove", (e) => montrer(e.clientX));
  el.addEventListener("mouseleave", cacher);
  el.addEventListener("touchstart", (e) => montrer(e.touches[0].clientX), { passive: true });
  el.addEventListener("touchmove", (e) => montrer(e.touches[0].clientX), { passive: true });
  el.addEventListener("touchend", () => setTimeout(cacher, 1200));
}

// ================================================================ PAGE : Entraînement (toi contre le robot)
function valeurPortefeuille(p) {
  if (!p) return null;
  let v = p.cash || 0;
  for (const pos of p.positions || []) v += pos.qte * (prixDe(pos.sym) ?? pos.prix_achat);
  return v;
}
function nouveauPortefeuille() {
  const r = reglages();
  return { capital: r.capital, mise: r.mise, frais: r.frais, cash: r.capital, positions: [], historique: [], depart: aujourdhui() };
}
PAGES.entrainement = () => {
  const moi = D.entrMoi || nouveauPortefeuille();
  const rob = D.entrRobot;
  const vMoi = valeurPortefeuille(moi), vRob = valeurPortefeuille(rob);
  const perf = (v, p) => v == null ? "" : `<span class="chiffre ${coul(v - p.capital)}">${signe(v - p.capital)} (${pct((v - p.capital) / p.capital * 100)})</span>`;
  let verdict = "Le robot n'a pas encore joué : il commence à sa première alerte d'achat.";
  if (rob && vMoi != null && vRob != null) {
    const ecart = (vMoi - moi.capital) - (vRob - rob.capital);
    verdict = Math.abs(ecart) < 0.005 ? "🤝 Égalité parfaite pour l'instant." : ecart > 0 ? `🏆 Tu bats le robot de ${nb(ecart)} €` : `🤖 Le robot mène de ${nb(-ecart)} €`;
  }
  let html = `<h1 class="titre-page">Entraînement</h1><p class="sous-titre">Argent fictif uniquement. Même argent de départ, même mise et mêmes frais pour toi et le robot.</p>
    <div class="grille-2">
      <div class="carte"><div class="etiquette">🧑 Toi</div><div class="gros-chiffre">${nb(vMoi)} €</div>${perf(vMoi, moi)}<div class="petit gris" style="margin-top:6px">Disponible : ${nb(moi.cash)} € · ${moi.positions.length} en cours</div></div>
      <div class="carte"><div class="etiquette">🤖 Le robot</div>${rob ? `<div class="gros-chiffre">${nb(vRob)} €</div>${perf(vRob, rob)}<div class="petit gris" style="margin-top:6px">Disponible : ${nb(rob.cash)} € · ${rob.positions.length} en cours</div>` : `<div class="gros-chiffre gris">—</div>`}</div>
    </div>
    <div class="carte centre"><b>${verdict}</b></div>
    ${blocProgression(moi, rob, vMoi, vRob)}
    <div class="carte"><label class="etiquette" for="recherche-achat">🛒 Acheter ce que tu veux</label>
      <input id="recherche-achat" class="champ" placeholder="Nom ou symbole" autocomplete="off" value="${esc(etatUI["recherche-achat"] || "")}">
      <div id="recherche-achat-res" class="resultats">${resultatsRecherche(etatUI["recherche-achat"] || "", "acheter")}</div></div>`;
  html += `<div class="carte"><h3>Mes trades en cours</h3>${moi.positions.length ? moi.positions.map((p) => lignePosition(p, moi, true)).join("") : '<div class="vide petit">Aucun trade en cours. Achète depuis une alerte ou avec la recherche ci-dessus.</div>'}</div>`;
  if (rob) html += `<div class="carte"><h3>Trades du robot en cours</h3>${rob.positions.length ? rob.positions.map((p) => lignePosition(p, rob, false)).join("") : '<div class="vide petit">Le robot attend une alerte d\'achat.</div>'}</div>`;
  const histo = [...(moi.historique || []).map((h) => ({ ...h, qui: "🧑" })), ...((rob?.historique) || []).map((h) => ({ ...h, qui: "🤖" }))]
    .sort((a, b) => (b.date_vente || "").localeCompare(a.date_vente || "")).slice(0, 40);
  html += `<div class="carte"><h3>Historique</h3>${histo.length ? histo.map((h) => `<div class="liste-ligne" data-action="ouvrir" data-v="#fiche/${esc(h.sym)}"><div><div class="nom">${h.qui} ${esc(h.nom)}</div><div class="petit gris">${esc(dateFr(h.date))} → ${esc(dateFr(h.date_vente))} · ${esc(h.raison || "")}</div>${h.pourquoi ? `<div class="petit gris">« ${esc(h.pourquoi)} »</div>` : ""}</div><span class="chiffre ${coul(h.gain)}">${signe(h.gain)}</span></div>`).join("") : '<div class="vide petit">Pas encore de trade terminé.</div>'}</div>`;
  const r = reglages();
  html += `<div class="carte"><h3>Réglages de la simulation</h3>
    <label class="etiquette">Argent de départ (€)</label><input class="champ" inputmode="decimal" data-reglage="capital" value="${esc(r.capital)}">
    <label class="etiquette">Mise par achat (€)</label><input class="champ" inputmode="decimal" data-reglage="mise" value="${esc(r.mise)}">
    <label class="etiquette">Frais de courtage</label><select class="champ" data-reglage="frais">${Object.entries(FRAIS_NOMS).map(([k, t]) => `<option value="${k}" ${r.frais === k ? "selected" : ""}>${t}</option>`).join("")}</select>
    <p class="texte-aide">L'argent de départ s'applique quand tu recommences à zéro. Le robot prend ces réglages à son démarrage.</p>
    <button class="btn btn-rouge" data-action="reinit">↺ Recommencer à zéro</button></div>`;
  return html;
};
// ---------------------------------------------------------------- gamification : niveaux, badges, classement
const NIVEAUX = [
  [0, "🌱", "Débutant"], [60, "📘", "Apprenti"], [160, "🌿", "Trader en herbe"],
  [320, "🔍", "Analyste"], [560, "♟️", "Stratège"], [900, "🦅", "Expert"], [1400, "👑", "Maître de la bourse"],
];
let serieMaj = false;
function majSerieVisites() {
  if (serieMaj || !D.utilisateur) return;
  serieMaj = true;
  const auj = aujourdhui(), v = D.moi.visites || {};
  if (v.derniere === auj) return;
  const hier = new Date(Date.now() - 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const serie = v.derniere === hier ? (v.serie || 0) + 1 : 1;
  sauverMoi({ visites: { derniere: auj, serie, record: Math.max(serie, v.record || 0) } }).catch(() => {});
}
function statsTrades(p) {
  const h = p?.historique || [], pos = p?.positions || [];
  const gagnants = h.filter((x) => (x.gain || 0) > 0);
  let suite = 0, meilleureSuite = 0;
  [...h].sort((a, b) => (a.date_vente || "").localeCompare(b.date_vente || "")).forEach((x) => { suite = (x.gain || 0) > 0 ? suite + 1 : 0; meilleureSuite = Math.max(meilleureSuite, suite); });
  const jours = (x) => (new Date(x.date_vente) - new Date(x.date)) / 864e5;
  return {
    nb: h.length, achats: h.length + pos.length, gagnants: gagnants.length,
    taux: h.length ? Math.round(gagnants.length / h.length * 100) : null,
    total: h.reduce((s, x) => s + (x.gain || 0), 0),
    meilleur: h.reduce((m, x) => Math.max(m, x.gain || 0), 0),
    meilleureSuite,
    depuisAlerte: [...h, ...pos].some((x) => /^Alerte/.test(x.pourquoi || "")),
    pourquoi: [...h, ...pos].filter((x) => (x.pourquoi || "").trim()).length,
    patient: h.some((x) => jours(x) >= 10),
    stopRespecte: h.some((x) => /stop/i.test(x.raison || "")),
    differentes: new Set([...h, ...pos].map((x) => x.sym)).size,
  };
}
function badgesDe(st, bat, serie) {
  return [
    ["🛒", "Premier pas", "Faire ton premier achat fictif", st.achats >= 1],
    ["🎯", "Premier trade gagnant", "Revendre une action avec un gain", st.gagnants >= 1],
    ["🔔", "À l'écoute du robot", "Acheter depuis une alerte", st.depuisAlerte],
    ["✍️", "Je sais pourquoi", "Noter la raison de 3 achats", st.pourquoi >= 3],
    ["🧭", "Explorateur", "Essayer 5 entreprises différentes", st.differentes >= 5],
    ["⏳", "Patient", "Garder une action au moins 10 jours", st.patient],
    ["🔥", "En feu", "3 trades gagnants de suite", st.meilleureSuite >= 3],
    ["📚", "Expérimenté", "Terminer 10 trades", st.nb >= 10],
    ["📅", "Assidu", "Ouvrir BipBourse 5 jours de suite", serie >= 5],
    ["🏆", "Plus fort que la machine", "Être devant le robot", bat],
  ].map(([ico, nom, desc, ok]) => ({ ico, nom, desc, ok: !!ok }));
}
function xpDe(st, badges) {
  return st.achats * 10 + st.nb * 10 + st.gagnants * 20 + badges.filter((b) => b.ok).length * 40;
}
function niveauDe(xp) {
  let i = 0; while (i + 1 < NIVEAUX.length && xp >= NIVEAUX[i + 1][0]) i++;
  const [seuil, ico, nom] = NIVEAUX[i], suivant = NIVEAUX[i + 1];
  return { num: i + 1, ico, nom, seuil, suivant: suivant ? suivant[0] : null, nomSuivant: suivant ? suivant[2] : null,
    pct: suivant ? Math.round((xp - seuil) / (suivant[0] - seuil) * 100) : 100 };
}
function annoncerNouveauxBadges(badges) {
  const cle = "bipbourse-badges", vus = new Set(JSON.parse(localStorage.getItem(cle) || "null") || []);
  const premiereFois = !localStorage.getItem(cle);
  const nouveaux = badges.filter((b) => b.ok && !vus.has(b.nom));
  if (!nouveaux.length) return;
  nouveaux.forEach((b) => vus.add(b.nom));
  localStorage.setItem(cle, JSON.stringify([...vus]));
  if (premiereFois) return; // pas de pluie de confettis pour les badges déjà gagnés avant cette version
  const b = nouveaux[0];
  toast(`🏅 Nouveau badge : <b>${esc(b.ico + " " + b.nom)}</b>${nouveaux.length > 1 ? ` (+${nouveaux.length - 1})` : ""}`, 5000);
  confettis();
}
function confettis() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const zone = document.createElement("div");
  zone.className = "confettis";
  const acc = getComputedStyle(document.documentElement).getPropertyValue("--lime").trim() || "#6fe03f";
  const couleurs = [acc, acc, "#ffb547", "#ffffff", "#ff4d5e"];
  for (let i = 0; i < 70; i++) {
    const c = document.createElement("i");
    c.style.left = Math.random() * 100 + "%";
    c.style.background = couleurs[i % couleurs.length];
    c.style.animationDelay = Math.random() * 0.4 + "s";
    c.style.setProperty("--dx", (Math.random() * 120 - 60) + "px");
    c.style.setProperty("--r", (Math.random() * 720 - 360) + "deg");
    zone.appendChild(c);
  }
  document.body.appendChild(zone);
  setTimeout(() => zone.remove(), 2600);
}
function blocProgression(moi, rob, vMoi, vRob) {
  const st = statsTrades(moi), sr = statsTrades(rob);
  const gMoi = vMoi != null ? vMoi - moi.capital : 0, gRob = rob && vRob != null ? vRob - rob.capital : null;
  const bat = gRob != null && st.achats > 0 && gMoi > gRob;
  const serie = D.moi.visites?.serie || 0;
  const badges = badgesDe(st, bat, serie);
  const xp = xpDe(st, badges), niv = niveauDe(xp);
  apresRendu.push(() => annoncerNouveauxBadges(badges));
  const nbOk = badges.filter((b) => b.ok).length;
  const ligne = (titre, a, b, fmt, plusGrandGagne = true) => {
    const gagneMoi = a != null && b != null && (plusGrandGagne ? a > b : a < b), gagneRob = a != null && b != null && (plusGrandGagne ? b > a : b < a);
    return `<tr><td class="gris">${titre}</td><td class="${gagneMoi ? "gagne" : ""}">${a == null ? "—" : fmt(a)}</td><td class="${gagneRob ? "gagne" : ""}">${b == null ? "—" : fmt(b)}</td></tr>`;
  };
  return `<div class="carte niveau-carte">
      <div class="niveau-tete"><div class="niveau-ico">${niv.ico}</div>
        <div style="flex:1"><div class="etiquette">Niveau ${niv.num}</div><div class="niveau-nom">${niv.nom}</div>
          <div class="xp-barre"><div style="width:${niv.pct}%"></div></div>
          <div class="petit gris">${xp} XP${niv.suivant ? ` · encore ${niv.suivant - xp} XP pour « ${niv.nomSuivant} »` : " · niveau maximum !"}</div></div>
        <div class="serie" title="Jours de suite"><div class="serie-feu">🔥</div><div class="chiffre">${serie}</div><div class="petit gris">jour${serie > 1 ? "s" : ""}</div></div>
      </div>
      <p class="petit gris" style="margin:10px 0 0">Tu gagnes des XP en achetant (+10), en terminant un trade (+10), en gagnant (+20) et avec chaque badge (+40).</p>
    </div>
    <div class="carte"><div class="ligne"><h3 style="margin:0">Badges</h3><span class="petit gris">${nbOk} / ${badges.length}</span></div>
      <div class="badges">${badges.map((b) => `<div class="badge ${b.ok ? "ok" : ""}" title="${esc(b.desc)}"><div class="badge-ico">${b.ok ? b.ico : "🔒"}</div><div class="badge-nom">${esc(b.nom)}</div><div class="badge-desc">${esc(b.desc)}</div></div>`).join("")}</div></div>
    ${rob ? `<div class="carte"><h3>Classement</h3><table class="classement"><thead><tr><th></th><th>🧑 Toi</th><th>🤖 Robot</th></tr></thead><tbody>
      ${ligne("Gain total", gMoi, gRob, (x) => signe(x))}
      ${ligne("Trades terminés", st.nb, sr.nb, (x) => x)}
      ${ligne("Trades gagnants", st.taux, sr.taux, (x) => x + " %")}
      ${ligne("Meilleur trade", st.nb ? st.meilleur : null, sr.nb ? sr.meilleur : null, (x) => signe(x))}
      ${ligne("Meilleure série", st.meilleureSuite, sr.meilleureSuite, (x) => x)}
    </tbody></table></div>` : ""}`;
}

function lignePosition(p, port, moi) {
  const prix = prixDe(p.sym);
  const brut = prix != null ? p.qte * prix : null;
  const net = brut != null ? brut - fraisOrdre(brut, port.frais) : null;
  const cout = p.qte * p.prix_achat + (p.frais_achat || 0);
  const d = dev(p.sym);
  return `<div class="liste-ligne" style="flex-wrap:wrap" data-action="ouvrir" data-v="#fiche/${esc(p.sym)}">
    <div style="flex:1;min-width:180px"><div class="nom">${esc(p.nom)}</div><div class="petit gris">${nb(p.qte, 3)} à ${nb(p.prix_achat)} ${d} · ${esc(dateFr(p.date))}</div>${p.pourquoi ? `<div class="petit gris">« ${esc(p.pourquoi)} »</div>` : ""}</div>
    <div style="text-align:right"><div class="chiffre">${prix != null ? nb(prix) + " " + d : "…"}</div>${net != null ? `<div class="petit">Si je vends : <span class="chiffre ${coul(net - cout)}">${signe(net - cout)}</span></div>` : ""}</div>
    ${moi ? `<div class="btn-groupe" style="width:100%;justify-content:flex-end;margin-top:8px"><button class="btn btn-petit" data-action="vendre" data-v="${esc(p.id)}" data-part="0.5">½ Vendre la moitié</button><button class="btn btn-petit btn-lime" data-action="vendre" data-v="${esc(p.id)}" data-part="1">Tout vendre</button></div>` : ""}
  </div>`;
}
let achatEnCours = null;
function fenetreAchat(sym, nom, pourquoi) {
  suivreCours(sym);
  const r = reglages();
  achatEnCours = { sym, nom };
  ouvrirFenetre(`<h3>🛒 Acheter ${esc(nom)} (fictif)</h3>
    <div id="achat-prix" class="texte-aide">Prix actuel : …</div>
    <label class="etiquette" for="achat-montant">Montant (€)</label><input id="achat-montant" class="champ" inputmode="decimal" value="${esc(r.mise)}">
    <label class="etiquette" for="achat-pourquoi">Pourquoi tu l'achètes ?</label><input id="achat-pourquoi" class="champ" value="${esc(pourquoi)}" placeholder="Ex. le prix est sous la bande basse">
    <p id="achat-resume" class="texte-aide"></p>
    <div class="btn-groupe"><button class="btn" data-fermer>Annuler</button><button class="btn btn-lime" data-action="confirmer-achat">Acheter</button></div>`);
  majResumeAchat();
  const attendre = setInterval(() => { if ($("#fenetre").classList.contains("cache")) clearInterval(attendre); else majResumeAchat(); }, 800);
}
function majResumeAchat() {
  if (!achatEnCours || !$("#achat-resume")) return;
  const prix = prixDe(achatEnCours.sym), r = reglages();
  const moi = D.entrMoi || nouveauPortefeuille();
  const m = Number(String($("#achat-montant").value).replace(",", "."));
  $("#achat-prix").innerHTML = prix != null ? `Prix actuel : <b class="chiffre">${nb(prix)} ${dev(achatEnCours.sym)}</b>` : "Prix pas encore connu (le robot doit d'abord analyser cette action).";
  if (!(m > 0) || prix == null) { $("#achat-resume").textContent = ""; return; }
  const f = fraisOrdre(m, moi.frais || r.frais);
  $("#achat-resume").innerHTML = `${nb(m / prix, 4)} action(s) · frais ${nb(f)} € · total ${nb(m + f)} €<br>Disponible : ${nb(moi.cash)} €`;
}
async function confirmerAchat() {
  const { sym, nom } = achatEnCours;
  const prix = prixDe(sym);
  if (prix == null) { toast("Prix pas encore connu pour cette action."); return; }
  const moi = structuredClone(D.entrMoi || nouveauPortefeuille());
  const m = Number(String($("#achat-montant").value).replace(",", "."));
  if (!(m > 0)) { toast("Montant invalide."); return; }
  const f = fraisOrdre(m, moi.frais);
  if (m + f > moi.cash + 1e-9) { toast(`Pas assez d'argent fictif : il te reste ${nb(moi.cash)} €.`); return; }
  moi.cash -= m + f;
  moi.positions.push({ id: Date.now().toString(36), sym, nom, qte: m / prix, prix_achat: prix, date: aujourdhui(), frais_achat: f, pourquoi: ($("#achat-pourquoi").value || "").trim() });
  await setDoc(doc(db, "entrainement", PID), moi);
  fermerFenetre();
  toast(`✅ Achat fictif : ${esc(nom)} pour ${nb(m)} €`);
}
function fenetreVente(id, part) {
  const moi = D.entrMoi; const p = moi?.positions.find((x) => x.id === id);
  if (!p) return;
  const prix = prixDe(p.sym);
  if (prix == null) { toast("Prix pas encore connu."); return; }
  const qte = p.qte * part, brut = qte * prix, f = fraisOrdre(brut, moi.frais), net = brut - f;
  const cout = qte * p.prix_achat + (p.frais_achat || 0) * part;
  ouvrirFenetre(`<h3>${part < 1 ? "½ Vendre la moitié" : "Tout vendre"} : ${esc(p.nom)}</h3>
    <div class="ligne"><span class="gris">Prix actuel</span><span class="chiffre">${nb(prix)} ${dev(p.sym)}</span></div>
    <div class="ligne"><span class="gris">Tu touches (frais ${nb(f)} € déduits)</span><span class="chiffre">${nb(net)} €</span></div>
    <div class="ligne"><span class="gris">Résultat</span><span class="chiffre ${coul(net - cout)}">${signe(net - cout)}</span></div>
    <div class="btn-groupe" style="margin-top:16px"><button class="btn" data-fermer>Annuler</button><button class="btn btn-lime" data-action="confirmer-vente" data-v="${esc(id)}" data-part="${part}">Vendre</button></div>`);
}
async function confirmerVente(id, part) {
  const moi = structuredClone(D.entrMoi);
  const i = moi.positions.findIndex((x) => x.id === id);
  if (i < 0) return;
  const p = moi.positions[i], prix = prixDe(p.sym);
  const qte = p.qte * part, brut = qte * prix, f = fraisOrdre(brut, moi.frais), net = brut - f;
  const fa = (p.frais_achat || 0) * part;
  moi.cash += net;
  moi.historique = [...(moi.historique || []), { ...p, qte, frais_achat: fa, prix_vente: prix, date_vente: aujourdhui(), frais_vente: f, raison: part < 1 ? "Vente de la moitié" : "Vendu à la main", gain: net - (qte * p.prix_achat + fa) }].slice(-300);
  if (part >= 1) moi.positions.splice(i, 1);
  else { p.qte -= qte; p.frais_achat = (p.frais_achat || 0) - fa; }
  await setDoc(doc(db, "entrainement", PID), moi);
  fermerFenetre();
  toast(`✅ Vendu : ${signe(net - (qte * p.prix_achat + fa))}`);
}
function fenetreReinit() {
  const r = reglages();
  ouvrirFenetre(`<h3>↺ Recommencer à zéro ?</h3><p>Tes trades fictifs et ton historique seront effacés. Tu repars avec ${nb(r.capital)} €, une mise de ${nb(r.mise)} € et ${FRAIS_NOMS[r.frais]}.</p><p class="texte-aide">Le portefeuille du robot n'est pas touché.</p>
    <div class="btn-groupe"><button class="btn" data-fermer>Annuler</button><button class="btn btn-rouge" data-action="confirmer-reinit">Tout effacer</button></div>`);
}
async function reinitialiser() {
  await setDoc(doc(db, "entrainement", PID), nouveauPortefeuille());
  fermerFenetre();
  toast("✅ C'est reparti à zéro");
}

// ================================================================ PAGE : Réglages
const estIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function bandeauPleinEcran() {
  if (!estIOS || installee() || sessionStorage.getItem("bandeau-ferme")) return "";
  return `<div class="carte bandeau-installer"><div class="ligne"><b>📱 Pour avoir BipBourse en plein écran</b><button class="btn btn-petit" data-action="fermer-bandeau" aria-label="Fermer">✕</button></div>
    <p class="petit" style="margin:6px 0 0">Tu es dans Safari, qui garde ses barres. Installe l'appli : touche <b>Partager</b> (le carré avec la flèche ↑), puis <b>Sur l'écran d'accueil</b>, vérifie que <b>« Ouvrir comme app Web »</b> est activé, puis <b>Ajouter</b>. Ouvre ensuite BipBourse depuis sa nouvelle icône.</p></div>`;
}
const installee = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
PAGES.reglages = () => {
  const n = { ...NOTIF_DEFAUT, ...(D.moi.notif || {}) };
  const perm = "Notification" in window ? Notification.permission : "absent";
  let etatNotif;
  if (estIOS && !installee()) etatNotif = `<p class="orange">Sur iPhone, ajoute d'abord BipBourse à l'écran d'accueil : dans Safari, touche <b>Partager</b> (le carré avec la flèche) → <b>Sur l'écran d'accueil</b>. Ouvre ensuite l'appli depuis son icône et reviens ici.</p>`;
  else if (perm === "granted") etatNotif = `<p class="lime">✅ Notifications autorisées sur cet appareil.</p><div class="btn-groupe"><button class="btn btn-petit" data-action="notifs">Réenregistrer cet appareil</button><button class="btn btn-petit" data-action="test-notif">Tester</button></div>`;
  else if (perm === "denied") etatNotif = `<p class="rouge">Les notifications sont bloquées. ${estIOS ? "Va dans Réglages de l'iPhone → Notifications → BipBourse, et active-les." : "Autorise-les dans les réglages du site de ton navigateur (le cadenas à côté de l'adresse)."}</p>`;
  else if (perm === "absent") etatNotif = `<p class="gris">Ce navigateur ne sait pas recevoir de notifications.</p>`;
  else etatNotif = `<button class="btn btn-lime" data-action="notifs">🔔 Activer les notifications</button>`;
  return `<h1 class="titre-page">Réglages</h1><p class="sous-titre">Connecté avec ${esc(D.utilisateur?.email)} · version ${VERSION_APPLI} · ${installee() ? "appli installée (plein écran)" : "ouverte dans le navigateur"}</p>
    ${carteThemes()}
    <div class="carte"><h3>🔔 Notifications</h3>${etatNotif}
      <div class="separateur"></div>
      ${[["achat", "🟢 Alertes d'achat"], ["mouvement", "🟡 Gros mouvements (plus de 5 %)"], ["brief", "☀️ Brief du matin (vers 9 h 05)"]].map(([k, t]) => `<label class="interrupteur"><span>${t}</span><input type="checkbox" data-notif="${k}" ${n[k] ? "checked" : ""}></label>`).join("")}
    </div>
    <div class="carte"><h3>🤖 Le robot</h3>
      <div class="ligne"><span class="gris">Dernière analyse</span><span>${ilYa(D.etat?.derniere)}</span></div>
      <div class="ligne"><span class="gris">Actions lues</span><span class="chiffre">${D.etat ? `${D.etat.lisibles}/${D.etat.total}` : "—"}</span></div>
      <p class="texte-aide">Il tourne tout seul sur GitHub, toutes les 30 minutes du lundi au vendredi de 9 h à 17 h 45, et une fois le soir pour les actions américaines. GitHub peut avoir quelques minutes de retard.</p></div>
    <div class="carte"><h3>ℹ️ À savoir</h3>
      <p class="texte-aide">BipBourse analyse seulement : il n'achète rien, ne se connecte à aucun courtier et n'utilise jamais d'argent réel. Les cours gratuits ont environ 15 minutes de retard. Ce n'est pas un conseil en investissement.</p></div>
    <div class="carte"><button class="btn btn-rouge" data-action="deconnexion">Se déconnecter</button></div>`;
};

// ---------------------------------------------------------------- notifications push
async function enregistrementSW() {
  return navigator.serviceWorker.register("./firebase-messaging-sw.js", { scope: "./" });
}
async function activerNotifications() {
  if (!(await isSupported())) { toast("Cet appareil ne gère pas les notifications web."); return; }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") { toast("Notifications refusées."); rendre(); return; }
  const reg = await enregistrementSW();
  await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: CLE_WEB_PUSH, serviceWorkerRegistration: reg });
  if (!token) { toast("Impossible d'obtenir l'adresse de notification."); return; }
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const id = [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  await setDoc(doc(db, "appareils", id), {
    token, cree: serverTimestamp(), profil: PID,
    appareil: estIOS ? (installee() ? "iPhone (appli)" : "iPhone (Safari)") : (navigator.userAgentData?.platform || navigator.platform || "Ordinateur"),
  });
  localStorage.setItem("bip-appareil", id);
  toast("✅ Notifications activées sur cet appareil");
  rendre();
}
async function testerNotification() {
  const reg = await navigator.serviceWorker.getRegistration("./");
  if (!reg) { toast("Touche d'abord « Réenregistrer cet appareil »."); return; }
  await reg.showNotification("🟢 Test BipBourse", { body: "Les notifications marchent sur cet appareil.", icon: "icones/icone-192.png" });
}
async function preparerMessagesPremierPlan() {
  try {
    if (!(await isSupported())) return;
    if (Notification.permission === "granted") await enregistrementSW();
    onMessage(getMessaging(app), (m) => {
      const t = m.notification?.title || m.data?.titre || "BipBourse";
      const b = m.notification?.body || m.data?.texte || "";
      toast(`<b>${esc(t)}</b><br>${esc(b)}`, 7000);
    });
  } catch (e) { console.warn(e); }
}
