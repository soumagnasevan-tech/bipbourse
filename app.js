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
import { PARCOURS, GRADES, LEXIQUE, CITATIONS, VRAI_FAUX } from "./formation-contenu.js?v=15";

import { RESUMES } from "./resumes.js?v=16";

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
const VERSION_APPLI = 18;
const NOTIF_DEFAUT = { achat: true, mouvement: true, brief: true, favori: true, calendrier: true, actu: true };
const SEUIL_FAVORI = 3;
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
  univers: [], bips: [], moi: {}, entrMoi: null, entrRobot: null, marche: null, alertes: [], etat: null,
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
    D.moiOk = true;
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
  ecoute(query(collection(db, "bips"), orderBy("ts", "desc"), limit(60)), (s) => {
    D.bips = s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((b) => !b.profils || b.profils.includes(PID));
    majCloche();
    rafraichir();
  });
  ecoute(doc(db, "actus", "jour"), (s) => { D.actus = s.data() || null; rafraichir(); });
  ecoute(doc(db, "calendrier", "prochains"), (s) => { D.calendrier = s.data() || null; rafraichir(); });
  ecoute(doc(db, "briefing", PID), (s) => { D.briefing = s.data() || null; rafraichir(); });
  ecoute(doc(db, "etat", "robot"), (s) => { D.etat = s.data() || null; finVerification(); rafraichir(); });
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

// pastille rouge sur l'icône de l'appli : effacée dès qu'on ouvre BipBourse
function effacerPastille() { try { navigator.clearAppBadge?.(); } catch {} }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") effacerPastille(); });
effacerPastille();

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
  majCloche();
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
    else if (a === "briefing-ecouter") ecouterBriefing();
    else if (a === "seuil-favori") fenetreSeuil(v);
    else if (a === "cal-tout") { etatUI.calTout = v === "1"; rendre(); }
    else if (a === "verifier") await lancerVerification();
    else if (a === "sauver-cle") await sauverCle();
    else if (a === "oublier-cle") { localStorage.removeItem("bip-cle-github"); toast("Clé retirée de cet appareil."); rendre(); }
    else if (a === "actu-filtre") { etatUI.actuMiennes = v === "1"; rendre(); }
    else if (a === "evt") fenetreEvt(v, el.dataset.s, el.dataset.n, el.dataset.d);
    else if (a === "choisir-seuil") await choisirSeuil(v, Number(el.dataset.seuil));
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
    else if (a.startsWith("f-")) actionFormation(a, v);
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
  if (e.target.id === "recherche-lexique") {
    F.lexique = e.target.value;
    const zone = document.getElementById("recherche-lexique-res");
    if (zone) zone.innerHTML = resultatsLexique(F.lexique);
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
  html += carteBriefingAccueil(heureP);

  // jauge + phrase du jour
  html += `<div class="carte cockpit-humeur">
    <div class="cockpit-jauge">${h ? jauge(h.ph) : jauge(50)}
      <div class="jauge-texte">${h ? `<div class="jauge-emoji">${h.emoji}</div><div class="nom">${h.texte}</div><div class="petit gris">${h.ph} % des actions montent</div>` : `<div class="petit gris">Humeur du marché : en attente du robot</div>`}</div></div>
    <div class="cockpit-phrase"><div class="etiquette">🤖 En une phrase</div><p>${esc(phraseDuJour(m, achats.length, mouv.length))}</p>
      <div class="ligne-verif"><span class="petit gris">Dernière analyse : ${ilYa(D.etat?.derniere)}</span>${boutonVerifier()}</div></div>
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

  html += carteAgendaAccueil();
  const actuMoi = actusFiltrees(true).slice(0, 2);
  if (actuMoi.length) html += `<div class="carte"><div class="ligne"><h3 style="margin:0">📰 L'actu de tes actions</h3><a class="petit" href="#actu">Tout voir ›</a></div>${actuMoi.map((a) => `<div class="liste-ligne" data-action="ouvrir" data-v="#actu/${esc(a.id)}"><div><div class="nom actu-mini">${esc(a.titre)}</div><div class="petit gris">${esc((THEMES_ACTU[a.theme] || THEMES_ACTU.autre)[0])} ${esc(a.source || "")}</div></div><span class="petit lime">💡</span></div>`).join("")}</div>`;
  // dernières alertes
  const dernieres = D.alertes.slice(0, 3);
  html += `<div class="carte"><div class="ligne"><h3 style="margin:0">Dernières alertes</h3><a class="petit" href="#alertes">Tout voir ›</a></div>
    ${dernieres.length ? dernieres.map((a) => `<div class="liste-ligne" data-action="ouvrir" data-v="#fiche/${esc(a.sym)}"><div><div class="nom">${a.type === "achat" ? (a.attention ? "⚠️" : "🟢") : "🟡"} ${esc(a.nom)}</div><div class="petit gris">${esc(dateFr(a.date))} · ${heure(a.ts)}</div></div><span class="chiffre ${coul(a.var)}">${pct(a.var)}</span></div>`).join("") : '<div class="vide petit">Pas encore d\'alerte.</div>'}</div>`;
  return html;
};

// ================================================================ Briefing du matin (30 secondes)
const heureH = (t) => (t || "").replace(/^0/, "").replace(":", " h ");
const briefingDuJour = () => D.briefing?.date === aujourdhui() ? D.briefing : null;
function carteBriefingAccueil(heureP) {
  const b = briefingDuJour();
  const semaine = [1, 2, 3, 4, 5].includes(new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" })).getDay());
  if (!b) {
    if (!semaine || heureP >= 12) return "";
    return `<div class="carte briefing-attente"><span class="briefing-meteo">☕</span><div><div class="etiquette">Briefing du matin</div><div class="petit gris">Le robot le prépare vers 8 h 30, avant l'ouverture de 9 h.</div></div></div>`;
  }
  if (heureP >= 13) {
    return `<a class="carte lien briefing-mini" href="#briefing"><span>${esc(b.meteo)}</span><span class="petit">Relire le briefing de ${esc(heureH(b.heure))}</span><span class="petit gris">›</span></a>`;
  }
  const p = b.points?.[0];
  return `<a class="carte lien briefing-carte" href="#briefing">
    <div class="briefing-haut"><span class="briefing-meteo">${esc(b.meteo)}</span>
      <div style="flex:1"><div class="etiquette">☀️ Briefing du matin · 30 s</div><div class="nom">${esc(b.meteo_txt)}</div></div>
      <span class="pastille briefing-lire">▶ Lire</span></div>
    ${p ? `<p class="briefing-extrait">${esc(p.ico)} ${esc(p.texte)}</p>` : ""}
    <div class="briefing-monde">${(b.monde || []).slice(0, 4).map((m) => `<span><span class="petit">${esc(m.ico)} ${esc(m.nom)}</span> <b class="chiffre ${coul(m.var)}">${pct(m.var)}</b></span>`).join("")}</div>
  </a>`;
}
PAGES.briefing = () => {
  const b = D.briefing;
  let html = `<p><a href="#accueil">‹ Accueil</a></p>`;
  if (!b) return html + `<h1 class="titre-page">Briefing du matin</h1><div class="carte vide">Pas encore de briefing.<br>Le robot le prépare chaque jour de bourse vers 8 h 30, avant l'ouverture.</div>`;
  const vieux = b.date !== aujourdhui();
  html += `<div class="briefing-tete">
      <div class="briefing-meteo grand">${esc(b.meteo)}</div>
      <div><div class="etiquette">Briefing · ${esc(dateFr(b.date))} · ${esc(heureH(b.heure))}</div>
        <h1 class="titre-page briefing-titre">${esc(b.meteo_txt)}</h1></div>
    </div>
    ${vieux ? `<p class="orange petit">C'est le dernier briefing préparé. Le prochain arrive le prochain jour de bourse, vers 8 h 30.</p>` : ""}
    <div class="briefing-barre"><div></div></div>
    <div class="btn-groupe" style="margin:0 0 14px"><button class="btn btn-petit" data-action="briefing-ecouter">${parleEnCours ? "⏹ Arrêter" : "🔊 Écouter (30 s)"}</button></div>
    <div class="carte"><div class="etiquette">⚡ L'essentiel</div>
      ${(b.points || []).map((p, i) => `<div class="briefing-point" style="--i:${i}"><span>${esc(p.ico)}</span><p>${esc(p.texte)}</p></div>`).join("")}</div>`;
  if (b.monde?.length) {
    html += `<div class="carte"><div class="etiquette">🌍 Les marchés du monde</div><div class="briefing-grille">
      ${b.monde.map((m) => `<div class="briefing-indice"><div class="petit">${esc(m.ico)} ${esc(m.nom)}</div><div class="petit gris">${esc(m.info || "")}</div>
        <div class="chiffre">${nb(m.prix, m.prix > 100 ? 0 : m.prix > 10 ? 2 : 4)}</div><div class="chiffre ${coul(m.var)}">${pct(m.var)}</div></div>`).join("")}
    </div><p class="petit gris" style="margin:10px 0 0">New York ferme à 22 h (heure de Paris), Tokyo à 7 h 30 : c'est la « nuit » des marchés avant l'ouverture de Paris.</p></div>`;
  }
  if (b.agenda?.length) {
    html += `<div class="carte"><div class="etiquette">📅 Aujourd'hui</div>${b.agenda.map((e) => `<div class="liste-ligne" data-action="ouvrir" data-v="#fiche/${esc(e.sym)}"><div><div class="nom">${esc(e.ico || "📅")} ${esc(e.nom)}</div><div class="petit gris">${esc(e.texte)}</div></div><span class="petit gris">›</span></div>`).join("")}</div>`;
  }
  if (b.actus?.length) {
    html += `<div class="carte"><div class="etiquette">📰 L'actu à connaître</div>${b.actus.map((a) => `<div class="liste-ligne" data-action="ouvrir" data-v="#actu/${esc(a.id)}"><div><div class="nom">${esc(a.titre)}</div><div class="petit gris">${esc(a.source || "")}</div></div><span class="petit lime">💡 ›</span></div>`).join("")}</div>`;
  }
  if (b.alertes?.length) {
    html += `<div class="carte"><div class="etiquette">🤖 Ce que le robot a vu</div>${b.alertes.map((a) => `<div class="liste-ligne" data-action="ouvrir" data-v="#fiche/${esc(a.sym)}"><div><div class="nom">${a.type === "achat" ? (a.attention ? "⚠️" : "🟢") : "🟡"} ${esc(a.nom)}</div><div class="petit gris">${esc(dateFr(a.date))} · ${a.type === "achat" ? "achat possible" : "gros mouvement"}</div></div><span class="chiffre ${coul(a.var)}">${pct(a.var)}</span></div>`).join("")}</div>`;
  }
  if (b.favoris?.length) {
    html += `<div class="carte"><div class="etiquette">⭐ Tes actions suivies</div>${b.favoris.map((f) => `<div class="liste-ligne" data-action="ouvrir" data-v="#fiche/${esc(f.s)}"><div><div class="nom">${esc(f.n)}</div><div class="petit gris">${nb(f.prix)} ${dev(f.s)}</div></div><span class="chiffre ${coul(f.var)}">${pct(f.var)}</span></div>`).join("")}</div>`;
  }
  html += `<p class="petit gris centre">Ce briefing résume des chiffres publics. Ce n'est pas un conseil : c'est toi qui décides.</p>`;
  return html;
};
let parleEnCours = false;
function ecouterBriefing() {
  if (!("speechSynthesis" in window)) { toast("Ton appareil ne sait pas lire à voix haute."); return; }
  if (parleEnCours) { speechSynthesis.cancel(); parleEnCours = false; rendre(); return; }
  const b = D.briefing;
  if (!b) return;
  const texte = [b.meteo_txt + ".", ...(b.points || []).map((p) => p.texte)].join(" ").replace(/\+/g, "plus ").replace(/−|-(?=\d)/g, "moins ").replace(/%/g, " pour cent");
  const u = new SpeechSynthesisUtterance(texte);
  u.lang = "fr-FR"; u.rate = 1.05;
  const voix = speechSynthesis.getVoices().find((v) => v.lang?.startsWith("fr"));
  if (voix) u.voice = voix;
  u.onend = u.onerror = () => { parleEnCours = false; rendre(); };
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  parleEnCours = true; rendre();
}

// ================================================================ Bips (historique des notifications)
const msDe = (ts) => ts?.toMillis ? ts.toMillis() : ts?.toDate ? +ts.toDate() : 0;
function nbBipsNonLus() {
  const vu = D.moi.bips_vu || 0;
  return D.bips.filter((b) => msDe(b.ts) > vu).length;
}
function majCloche() {
  const el = $("#cloche-nb");
  if (!el) return;
  const n = D.moiOk ? nbBipsNonLus() : 0;
  el.textContent = n > 9 ? "9+" : n;
  el.classList.toggle("cache", !n);
}
const SORTES_BIP = { achat: ["🟢", "Achat possible"], mouvement: ["🟡", "Gros mouvement"], brief: ["☀️", "Briefing"], favori: ["⭐", "Action suivie"], calendrier: ["📅", "Calendrier"], actu: ["📰", "Actu"] };
PAGES.bips = () => {
  const vu = D.moi.bips_vu || 0;
  const dernier = msDe(D.bips[0]?.ts);
  if (dernier > vu) setTimeout(() => sauverMoi({ bips_vu: dernier }).catch(() => {}), 1500);
  let html = `<h1 class="titre-page">Tes bips</h1><p class="sous-titre">Tout ce que le robot t'a envoyé, même si tu as raté la notification.</p>`;
  if (!D.bips.length) return html + `<div class="carte vide">Pas encore de bip.<br>Le robot t'en enverra dès qu'il repère quelque chose.</div>`;
  let jour = null;
  html += D.bips.map((b) => {
    const d = b.ts?.toDate ? b.ts.toDate().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }) : "";
    const tete = d !== jour ? ((jour = d), `<div class="etiquette" style="margin:16px 0 8px">${esc(dateFr(d))}</div>`) : "";
    const [ico, nom] = SORTES_BIP[b.sorte] || ["🔔", "Bip"];
    return tete + `<div class="carte lien bip ${msDe(b.ts) > vu ? "nouveau" : ""}" data-action="ouvrir" data-v="${esc(b.lien || "#alertes")}">
      <div class="ligne"><span class="petit gris">${ico} ${esc(nom)} · ${heure(b.ts)}</span>${msDe(b.ts) > vu ? '<span class="pastille vert">nouveau</span>' : ""}</div>
      <div class="nom" style="margin-top:4px">${esc(b.titre)}</div><div class="petit">${esc(b.texte)}</div></div>`;
  }).join("");
  return html;
};

// ================================================================ Calendrier des événements
const EVT = {
  resultats: ["📊", "Résultats", "L'entreprise publie ses comptes : combien elle a vendu et gagné. Si c'est mieux ou moins bien que prévu, l'action peut bouger fort (5 %, 10 %, parfois plus) le jour même. Beaucoup d'investisseurs évitent d'acheter juste avant."],
  detachement: ["💶", "Dividende détaché", "C'est le jour où le dividende « sort » de l'action : le prix baisse d'environ le montant du dividende à l'ouverture. Ce n'est pas une mauvaise nouvelle, c'est mécanique. Pour toucher le dividende, il faut avoir l'action la veille au soir."],
  paiement: ["💰", "Dividende versé", "L'argent du dividende arrive sur le compte des actionnaires. Le prix de l'action ne bouge pas pour ça (la baisse a eu lieu le jour du détachement)."],
  bce: ["🏦", "Taux de la BCE", "La Banque centrale européenne décide de ses taux d'intérêt. S'ils baissent, emprunter coûte moins cher : c'est souvent bon pour la Bourse. S'ils montent, c'est l'inverse. Les banques sont les plus touchées."],
  fed: ["🏦", "Taux de la Fed", "La banque centrale américaine décide de ses taux. Wall Street réagit le soir même (vers 20 h à Paris), et Paris le lendemain matin."],
};
function mesSymboles() {
  const s = new Set((D.moi.favoris || []).map((f) => f.s));
  (D.entrMoi?.positions || []).forEach((p) => s.add(p.sym));
  return s;
}
function evenementsCal(tout = false) {
  const ev = D.calendrier?.evenements || [];
  const auj = aujourdhui();
  const mes = mesSymboles();
  return ev.filter((e) => e.date >= auj && (tout || mes.has(e.sym) || !e.sym));
}
const dansJours = (iso) => Math.round((new Date(iso + "T12:00:00") - new Date(aujourdhui() + "T12:00:00")) / 864e5);
function quandEvt(iso) {
  const n = dansJours(iso);
  return n === 0 ? "aujourd'hui" : n === 1 ? "demain" : `dans ${n} j`;
}
function ligneEvt(e) {
  const [ico, nom] = EVT[e.type] || ["📅", e.type];
  const mes = mesSymboles().has(e.sym);
  const montant = e.montant ? ` · ${nb(e.montant)} ${dev(e.sym)} par action` : "";
  return `<div class="liste-ligne evt ${mes ? "mien" : ""}" data-action="evt" data-v="${esc(e.type)}" data-s="${esc(e.sym)}" data-n="${esc(e.nom)}" data-d="${esc(e.date)}">
    <div class="evt-ico">${ico}</div>
    <div style="flex:1;min-width:0"><div class="nom">${esc(e.nom)}${mes ? ' <span class="lime">★</span>' : ""}</div><div class="petit gris">${esc(nom)}${e.estime ? " (date estimée)" : ""}${montant}</div></div>
    <span class="pastille ${dansJours(e.date) <= 1 ? "orange" : ""}">${quandEvt(e.date)}</span></div>`;
}
function ongletsInfos(actif) {
  const o = [["marche", "📈 Marché"], ["calendrier", "📅 Calendrier"], ["actu", "📰 Actu"]];
  return `<div class="onglets-infos">${o.map(([k, t]) => `<a href="#${k}" class="${actif === k ? "actif" : ""}">${t}</a>`).join("")}</div>`;
}
PAGES.calendrier = () => {
  const tout = etatUI.calTout;
  let html = ongletsInfos("calendrier") + `<h1 class="titre-page">Calendrier</h1><p class="sous-titre">Les rendez-vous qui font bouger les actions : résultats, dividendes, banques centrales.</p>
    <div class="btn-groupe" style="margin-bottom:14px">
      <button class="btn btn-petit ${!tout ? "actif" : ""}" data-action="cal-tout" data-v="0">⭐ Mes actions</button>
      <button class="btn btn-petit ${tout ? "actif" : ""}" data-action="cal-tout" data-v="1">Toutes les actions</button></div>`;
  if (!D.calendrier) return html + `<div class="carte vide">Le calendrier n'est pas encore prêt.<br>Le robot le prépare chaque jour de bourse vers 8 h 30.</div>`;
  const ev = evenementsCal(tout).filter((e) => dansJours(e.date) <= (tout ? 45 : 90));
  if (!ev.length) return html + `<div class="carte vide">Aucun rendez-vous connu pour tes actions dans les 3 prochains mois.<br><button class="btn btn-petit" data-action="cal-tout" data-v="1" style="margin-top:10px">Voir toutes les actions</button></div>`;
  // regrouper par semaine
  const titreSemaine = (iso) => {
    const n = dansJours(iso), j = (new Date(aujourdhui() + "T12:00:00").getDay() + 6) % 7;
    if (n < 7 - j) return "Cette semaine";
    if (n < 14 - j) return "Semaine prochaine";
    return new Date(iso + "T12:00:00").toLocaleDateString("fr-FR", { month: "long", year: "numeric" }).replace(/^./, (c) => c.toUpperCase());
  };
  let groupe = null, jour = null;
  html += ev.map((e) => {
    let tete = "";
    const g = titreSemaine(e.date);
    if (g !== groupe) { tete += `${groupe ? "</div>" : ""}<div class="etiquette" style="margin:18px 0 8px">${esc(g)}</div><div class="carte">`; groupe = g; jour = null; }
    if (e.date !== jour) { tete += `<div class="evt-jour">${esc(dateFr(e.date))}</div>`; jour = e.date; }
    return tete + ligneEvt(e);
  }).join("") + "</div>";
  html += `<p class="petit gris">Dates publiées par les entreprises (via Yahoo Finance) : elles peuvent encore changer. Mis à jour ${ilYa(D.calendrier.maj)}.</p>`;
  return html;
};
function fenetreEvt(type, sym, nom, date) {
  const [ico, titre, texte] = EVT[type] || ["📅", "Événement", ""];
  ouvrirFenetre(`<h3>${ico} ${esc(titre)} · ${esc(nom)}</h3>
    <p class="petit gris">${esc(dateFr(date))} (${quandEvt(date)})</p>
    <p class="explique-phrase">${esc(texte)}</p>
    ${type === "resultats" ? `<div class="explique-point"><span>🤖</span><div>Le robot de ta stratégie ne tient pas compte des résultats. Si une alerte d'achat tombe juste avant, prudence : la réaction peut être violente dans les deux sens.</div></div>` : ""}
    <div class="btn-groupe">${sym ? `<button class="btn" data-action="ouvrir" data-v="#fiche/${esc(sym)}" data-fermer>📈 Voir la fiche</button>` : ""}<button class="btn btn-lime" data-fermer>J'ai compris</button></div>`);
}
function carteAgendaAccueil() {
  const ev = evenementsCal(false).filter((e) => dansJours(e.date) <= 7);
  if (!ev.length) return "";
  return `<div class="carte"><div class="ligne"><h3 style="margin:0">📅 Cette semaine</h3><a class="petit" href="#calendrier">Calendrier ›</a></div>${ev.slice(0, 4).map(ligneEvt).join("")}</div>`;
}

// ================================================================ Explique-moi l'actu
// [icône, nom du thème, ce que ça veut dire, effet si bonne nouvelle, effet si mauvaise, effet si on ne sait pas]
const THEMES_ACTU = {
  resultats: ["📊", "Résultats", "L'entreprise a publié ses comptes : combien elle a vendu et combien elle a gagné.", "Des chiffres meilleurs que prévu font souvent monter l'action.", "Des chiffres décevants font souvent baisser l'action, parfois fort.", "Ce qui compte, ce n'est pas le chiffre lui-même mais la comparaison avec ce que les analystes attendaient."],
  previsions: ["🔮", "Prévisions", "L'entreprise a changé ce qu'elle pense gagner dans les mois qui viennent.", "Relever ses objectifs est un signal de confiance : l'action monte souvent.", "Baisser ses objectifs (un « avertissement ») fait presque toujours chuter l'action.", "La Bourse regarde l'avenir : les prévisions comptent souvent plus que les résultats passés."],
  recommandation: ["🧐", "Avis d'analyste", "Une banque ou un bureau d'analyse donne son avis sur l'action (acheter, garder, vendre) et un « objectif de cours ».", "Un avis plus positif peut faire monter l'action, surtout le jour même.", "Un avis plus négatif peut faire baisser l'action, surtout le jour même.", "C'est un avis, pas une vérité : l'effet dure rarement longtemps."],
  dividende: ["💶", "Dividende", "L'entreprise reverse une partie de ses bénéfices aux actionnaires (dividende) ou rachète ses propres actions.", "Un dividende en hausse ou un rachat d'actions est en général bien vu.", "Un dividende réduit ou supprimé est un mauvais signal.", "Le jour du détachement, le prix baisse mécaniquement du montant du dividende."],
  acquisition: ["🤝", "Rachat d'entreprise", "Une entreprise en achète une autre, fusionne, ou vend une de ses activités.", "Le marché pense que l'opération est une bonne affaire.", "Le marché trouve l'opération trop chère ou risquée.", "En général, l'action de l'entreprise rachetée monte ; celle de l'acheteuse baisse un peu car elle paie cher."],
  contrat: ["📝", "Contrat", "L'entreprise a gagné une commande ou un contrat.", "Un gros contrat, c'est du chiffre d'affaires en plus : plutôt bon pour l'action.", "Un contrat perdu ou annulé pèse sur l'action.", "L'effet dépend de la taille du contrat par rapport à l'entreprise."],
  justice: ["⚖️", "Justice", "L'entreprise est visée par une enquête, une amende ou un procès.", "Une affaire qui se termine bien retire un risque : l'action peut remonter.", "Une amende ou une enquête fait peur aux investisseurs : l'action peut baisser.", "Tant qu'on ne connaît pas l'issue, l'incertitude pèse un peu."],
  taux: ["🏦", "Taux d'intérêt", "Les banques centrales (BCE en Europe, Fed aux États-Unis) fixent le prix de l'argent emprunté.", "Des taux qui baissent rendent les crédits moins chers : c'est en général bon pour la Bourse, surtout l'immobilier.", "Des taux qui montent (ou restent hauts) freinent l'économie : pas bon pour la Bourse, sauf parfois pour les banques.", "Les marchés guettent chaque mot des banquiers centraux : une phrase peut tout faire bouger."],
  inflation: ["🛒", "Inflation", "L'inflation, c'est la hausse des prix dans les magasins.", "Une inflation qui ralentit permet aux banques centrales de baisser les taux : plutôt bon pour la Bourse.", "Une inflation qui accélère pousse les taux à rester hauts : plutôt mauvais pour la Bourse.", "Les banques centrales visent environ 2 % d'inflation par an."],
  petrole: ["🛢️", "Pétrole", "Le prix du baril de pétrole a bougé.", "Un pétrole plus cher aide les pétroliers, mais coûte cher aux compagnies aériennes, aux transporteurs et aux chimistes.", "Un pétrole moins cher pèse sur les pétroliers, mais aide les compagnies aériennes et les consommateurs.", "Le pétrole influence l'inflation, donc aussi les taux d'intérêt."],
  douanes: ["🚧", "Droits de douane", "Des taxes sur les produits importés entre pays (souvent entre les États-Unis, l'Europe et la Chine).", "Moins de taxes, c'est bon pour les entreprises qui exportent beaucoup.", "Plus de taxes, c'est mauvais pour les entreprises qui exportent beaucoup : luxe, voitures, spiritueux, avions.", "Ces annonces changent souvent : la Bourse réagit fort puis se calme."],
  chine: ["🇨🇳", "Chine", "Une nouvelle sur l'économie chinoise, très importante pour beaucoup d'entreprises françaises.", "Une Chine qui va mieux achète plus : bon pour le luxe, l'automobile, les spiritueux.", "Une Chine qui ralentit achète moins : mauvais pour le luxe, l'automobile, les spiritueux.", "Le luxe français fait une grosse partie de ses ventes avec les clients chinois."],
  social: ["✊", "Social", "Grève, plan social ou suppressions de postes.", "Un accord qui met fin à une grève rassure.", "Une grève coûte de l'argent à l'entreprise ; un plan social montre souvent des difficultés.", "Parfois, la Bourse voit les économies de coûts d'un plan social d'un bon œil."],
  tech: ["🤖", "Tech et IA", "Une nouvelle sur l'intelligence artificielle, les puces ou le numérique.", "L'engouement pour l'IA fait monter les fabricants de puces et les géants du numérique.", "Un doute sur l'IA peut faire chuter fort les actions tech, qui sont chères.", "Les actions tech bougent souvent plus fort que les autres, dans les deux sens."],
  geopolitique: ["🌐", "Géopolitique", "Une tension entre pays (guerre, conflit, sanctions).", "Une détente rassure les marchés.", "Les conflits font peur : la Bourse baisse souvent, le pétrole et l'or montent, la défense monte.", "Souvent, le choc en Bourse est court si le conflit ne s'étend pas."],
  politique: ["🏛️", "Politique", "Une nouvelle politique (gouvernement, budget, élections).", "Plus de stabilité rassure les investisseurs.", "L'incertitude politique en France pèse surtout sur les banques françaises.", "La Bourse n'aime pas l'incertitude, mais l'effet est souvent limité."],
  notation: ["🅰️", "Note d'un pays", "Une agence (Moody's, Fitch, S&P) note la capacité d'un pays ou d'une entreprise à rembourser ses dettes.", "Une meilleure note fait baisser le coût des emprunts.", "Une note abaissée fait monter les taux d'emprunt : les banques sont les plus touchées.", "Ces notes sont souvent déjà anticipées par les marchés."],
  autre: ["📰", "Actualité", "Une nouvelle sur l'économie ou les entreprises.", "La nouvelle semble plutôt positive.", "La nouvelle semble plutôt négative.", "L'effet sur les actions n'est pas clair."],
};
// thème → secteurs touchés : [mots du secteur, facteur, raison]. Effet = facteur × sens de la nouvelle (ou défaut).
const SECTEURS_ACTU = {
  taux: { defaut: 0, s: [[["immobilier", "centres commerciaux"], 1, "l'immobilier vit du crédit"], [["banque"], -0.5, "les banques gagnent sur l'écart des taux"]] },
  inflation: { defaut: -1, s: [[["immobilier", "centres commerciaux"], 1, "sensible aux taux d'intérêt"]] },
  petrole: { defaut: 0, s: [[["petrole", "energie"], 1, "vend du pétrole ou du gaz"], [["transport aerien", "automobile", "chimie"], -1, "le carburant est un gros coût"]] },
  douanes: { defaut: -1, s: [[["luxe", "automobile", "spiritueux", "aeronautique", "vins"], 1, "exporte beaucoup"]] },
  chine: { defaut: 0, s: [[["luxe", "automobile", "spiritueux", "vins", "semi-conducteurs"], 1, "vend beaucoup en Chine"]] },
  tech: { defaut: 0, s: [[["puces", "semi-conducteurs", "logiciels", "informatique"], 1, "dans le secteur tech"]] },
  geopolitique: { defaut: -1, s: [[["defense"], -1, "les conflits font monter les budgets militaires"], [["transport aerien", "hotellerie", "aeroports"], 1, "le tourisme souffre des tensions"], [["petrole"], -1, "le pétrole monte avec les tensions"]] },
  politique: { defaut: -1, s: [[["banque"], 1, "les banques françaises y sont sensibles"]] },
  notation: { defaut: -1, s: [[["banque"], 1, "les banques détiennent beaucoup de dette publique"]] },
  social: { defaut: -1, s: [[["transport aerien", "aeroports"], 1, "les grèves clouent les avions au sol"]] },
};
const sansAccents = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
function nomAction(sym) {
  return (D.moi.favoris || []).find((f) => f.s === sym)?.n || D.univers.find((x) => x.s === sym)?.n || (D.entrMoi?.positions || []).find((p) => p.sym === sym)?.nom || sym;
}
function effetsActu(a) {
  const mes = mesSymboles();
  const out = [];
  (a.syms || []).filter((s) => mes.has(s)).forEach((s) => out.push({ sym: s, e: a.sens, pourquoi: "elle est directement citée" }));
  const regle = SECTEURS_ACTU[a.theme];
  if (regle) {
    const sens = a.sens || regle.defaut;
    mes.forEach((s) => {
      if (out.some((o) => o.sym === s)) return;
      const sect = sansAccents(RESUMES[s]?.[0]);
      if (!sect) return;
      for (const [mots, f, pourquoi] of regle.s) {
        if (mots.some((m) => sect.includes(m))) { out.push({ sym: s, e: Math.sign(f * sens), pourquoi: `${RESUMES[s][0].replace(/^\S+\s/, "")} : ${pourquoi}` }); break; }
      }
    });
  }
  return out;
}
function actusFiltrees(miennes) {
  const l = D.actus?.liste || [];
  if (!miennes) return l;
  const mes = mesSymboles();
  return l.filter((a) => (a.syms || []).some((s) => mes.has(s)) || effetsActu(a).length);
}
const FLECHE = (e) => e > 0 ? ['<span class="vert">↗</span>', "peut faire monter"] : e < 0 ? ['<span class="rouge">↘</span>', "peut faire baisser"] : ['<span class="gris">↔</span>', "effet incertain sur"];
function carteActu(a) {
  const [ico, theme] = THEMES_ACTU[a.theme] || THEMES_ACTU.autre;
  const eff = effetsActu(a);
  const quand = a.ts ? ilYa({ toDate: () => new Date(a.ts) }) : "";
  return `<a class="carte lien actu ${eff.length ? "mienne" : ""}" href="#actu/${esc(a.id)}">
    <div class="ligne"><span class="pastille">${ico} ${esc(theme)}</span><span class="petit gris">${esc(quand)}</span></div>
    <div class="nom actu-titre">${esc(a.titre)}</div>
    <div class="ligne"><span class="petit gris">${esc(a.source || "")}</span>${eff.length ? `<span class="petit">${eff.slice(0, 2).map((o) => `${FLECHE(o.e)[0]} ${esc(nomAction(o.sym))}`).join(" · ")}</span>` : ""}</div>
    <div class="actu-bouton">💡 Explique-moi</div></a>`;
}
PAGES.actu = (id) => {
  if (id) return pageUneActu(id);
  const miennes = etatUI.actuMiennes ?? true;
  let html = ongletsInfos("actu") + `<h1 class="titre-page">Explique-moi l'actu</h1><p class="sous-titre">Les nouvelles qui comptent, expliquées simplement, avec leur effet possible sur tes actions.</p>
    <div class="btn-groupe" style="margin-bottom:14px">
      <button class="btn btn-petit ${miennes ? "actif" : ""}" data-action="actu-filtre" data-v="1">⭐ Pour mes actions</button>
      <button class="btn btn-petit ${!miennes ? "actif" : ""}" data-action="actu-filtre" data-v="0">Toute l'actu</button></div>`;
  if (!D.actus) return html + `<div class="carte vide">Pas encore d'actualités.<br>Le robot les lit le matin vers 8 h 30, puis toutes les 90 minutes pendant la séance.</div>`;
  const l = actusFiltrees(miennes);
  if (!l.length) return html + `<div class="carte vide">Rien d'important sur tes actions en ce moment. 😌<br><button class="btn btn-petit" data-action="actu-filtre" data-v="0" style="margin-top:10px">Voir toute l'actu</button></div>`;
  return html + l.slice(0, 25).map(carteActu).join("") + `<p class="petit gris">Titres de Google Actualités, mis à jour ${ilYa(D.actus.maj)}. Les explications sont générées automatiquement à partir du titre : lis l'article pour les détails.</p>`;
};
function pageUneActu(id) {
  const a = (D.actus?.liste || []).find((x) => x.id === id);
  let html = `<p><a href="javascript:history.back()">‹ Retour</a></p>`;
  if (!a) return html + `<div class="carte vide">Cette nouvelle n'est plus dans la liste (elle date de plus de 2 jours).<br><a href="#actu">Voir l'actu du moment ›</a></div>`;
  const [ico, theme, quoi, bon, mauvais, neutre] = THEMES_ACTU[a.theme] || THEMES_ACTU.autre;
  const eff = effetsActu(a);
  const autres = (a.syms || []).filter((s) => !eff.some((o) => o.sym === s));
  html += `<div class="etiquette">${ico} ${esc(theme)} · ${esc(a.source || "")}</div>
    <h1 class="actu-grand-titre">${esc(a.titre)}</h1>
    <div class="carte explique-actu"><div class="explique-tete">💡 Ce que ça veut dire</div>
      <p class="explique-phrase">${esc(quoi)}</p>
      <div class="explique-point"><span>${a.theme === "petrole" ? (a.sens > 0 ? "📈" : a.sens < 0 ? "📉" : "🤔") : a.sens > 0 ? "🙂" : a.sens < 0 ? "😟" : "🤔"}</span><div>${a.theme === "petrole" ? (a.sens > 0 ? "Le pétrole <b>monte</b>. " + esc(bon) : a.sens < 0 ? "Le pétrole <b>baisse</b>. " + esc(mauvais) : esc(neutre)) : a.sens > 0 ? "La nouvelle a l'air <b>plutôt bonne</b>. " + esc(bon) : a.sens < 0 ? "La nouvelle a l'air <b>plutôt mauvaise</b>. " + esc(mauvais) : esc(neutre)}</div></div>
      ${a.sens !== 0 ? `<div class="explique-point"><span>📖</span><div>${esc(neutre)}</div></div>` : ""}
    </div>
    <div class="carte"><div class="etiquette">📈 Effet possible sur tes actions</div>
      ${eff.length ? eff.map((o) => { const [f, t] = FLECHE(o.e); return `<div class="liste-ligne" data-action="ouvrir" data-v="#fiche/${esc(o.sym)}"><div class="effet-fleche">${f}</div><div style="flex:1"><div class="nom">${esc(nomAction(o.sym))}</div><div class="petit gris">${t} cette action · ${esc(o.pourquoi)}</div></div><span class="petit gris">›</span></div>`; }).join("")
        : `<p class="gris" style="margin:8px 0 0">Aucune de tes actions suivies ou de ton entraînement n'est directement concernée.</p>`}
      ${autres.length ? `<p class="petit gris" style="margin:10px 0 0">Aussi citée${autres.length > 1 ? "s" : ""} : ${autres.map((s) => `<a href="#fiche/${esc(s)}">${esc(nomAction(s))}</a>`).join(", ")}</p>` : ""}
    </div>
    <p class="petit orange">⚠️ C'est une explication automatique à partir du titre, pas une certitude ni un conseil. Le marché peut réagir autrement, surtout si la nouvelle était déjà attendue.</p>
    <div class="btn-groupe"><a class="btn btn-lime" href="${esc(a.lien)}" target="_blank" rel="noopener">📰 Lire l'article</a><a class="btn" href="#actu">Toute l'actu</a></div>`;
  return html;
}

// ================================================================ « Vérifier maintenant » : lance le robot depuis l'appli
// La clé GitHub reste sur CET appareil (localStorage) : elle n'est jamais envoyée dans Firebase.
// Elle ne sert qu'à une chose : démarrer le robot de BipBourse (permission « Actions » sur ce seul dépôt).
const DEPOT = "soumagnasevan-tech/bipbourse";
const cleGithub = () => localStorage.getItem("bip-cle-github") || "";
let verifDepuis = Number(sessionStorage.getItem("bip-verif") || 0);
const verifEnCours = () => verifDepuis && Date.now() - verifDepuis < 8 * 60000 && !(msDe(D.etat?.derniere) > verifDepuis);
function boutonVerifier(petit = true) {
  if (verifEnCours()) return `<button class="btn ${petit ? "btn-petit" : ""} btn-verif encours" disabled><span class="tourne">↻</span> Le robot vérifie…</button>`;
  return `<button class="btn ${petit ? "btn-petit" : ""} btn-verif" data-action="verifier">🔄 Vérifier maintenant</button>`;
}
async function lancerVerification() {
  const cle = cleGithub();
  if (!cle) {
    ouvrirFenetre(`<h3>🔄 Vérifier maintenant</h3>
      <p>Pour lancer le robot depuis ton téléphone, BipBourse a besoin d'une <b>clé GitHub</b> (une seule fois par appareil).</p>
      <p class="petit gris">C'est GitHub qui fait tourner le robot : la clé permet juste à l'appli de lui dire « démarre ». Elle reste sur cet appareil.</p>
      <div class="btn-groupe"><a class="btn btn-lime" href="#reglages" data-fermer>Ajouter ma clé</a><button class="btn" data-fermer>Plus tard</button></div>`);
    return;
  }
  const r = await fetch(`https://api.github.com/repos/${DEPOT}/actions/workflows/robot.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: "Bearer " + cle, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { mode: "force" } }),
  });
  if (r.status === 204) {
    verifDepuis = Date.now();
    sessionStorage.setItem("bip-verif", String(verifDepuis));
    toast("🤖 C'est parti ! Le robot démarre sur GitHub.<br>Résultats dans 2 à 3 minutes.", 5000);
    rendre();
  } else if (r.status === 401) {
    toast("🔑 Clé refusée ou expirée : refais-en une dans Réglages.", 6000);
  } else if (r.status === 403 || r.status === 404) {
    toast("🔑 La clé n'a pas le droit de lancer le robot (permission « Actions : lecture et écriture » sur bipbourse).", 7000);
  } else {
    toast(`❌ GitHub n'a pas répondu (${r.status}). Réessaie dans un moment.`);
  }
}
function finVerification() {
  if (verifDepuis && msDe(D.etat?.derniere) > verifDepuis) {
    verifDepuis = 0;
    sessionStorage.removeItem("bip-verif");
    toast(`✅ Vérification terminée : ${D.etat?.nouvelles ? `${D.etat.nouvelles} nouvelle${D.etat.nouvelles > 1 ? "s" : ""} alerte${D.etat.nouvelles > 1 ? "s" : ""}` : "rien de nouveau"}.`, 5000);
  }
}
function carteCleGithub() {
  const cle = cleGithub();
  return `<div class="carte"><h3>🔄 Bouton « Vérifier maintenant »</h3>
    ${cle ? `<p class="lime">✅ Clé enregistrée sur cet appareil (…${esc(cle.slice(-4))}).</p>
      <div class="btn-groupe">${boutonVerifier()}<button class="btn btn-petit" data-action="oublier-cle">Retirer la clé</button></div>`
    : `<p>Ce bouton lance le robot tout de suite, sans attendre son prochain passage. Il faut une clé GitHub, à créer <b>une seule fois</b> :</p>
      <ol class="etapes-cle">
        <li>Ouvre <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">cette page de GitHub</a> (connecte-toi si besoin).</li>
        <li><b>Token name</b> : écris <span class="mono">BipBourse</span>. <b>Expiration</b> : choisis 1 an (366 days).</li>
        <li><b>Repository access</b> : « Only select repositories », puis choisis <span class="mono">bipbourse</span>.</li>
        <li><b>Permissions</b> → <b>Actions</b> : choisis <b>Read and write</b>. Ne touche à rien d'autre.</li>
        <li>En bas, <b>Generate token</b>, puis copie la clé (elle commence par <span class="mono">github_pat_</span>).</li>
        <li>Colle-la ici :</li>
      </ol>
      <div class="btn-groupe"><input id="cle-github" class="champ" style="flex:1;min-width:180px" type="password" placeholder="github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false">
      <button class="btn btn-lime" data-action="sauver-cle">Enregistrer</button></div>`}
    <p class="petit gris" style="margin:10px 0 0">La clé reste sur cet appareil : elle n'est jamais envoyée dans Firebase. Elle ne peut que démarrer le robot de BipBourse.</p></div>`;
}
async function sauverCle() {
  const v = ($("#cle-github")?.value || "").trim();
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(v)) { toast("Ça ne ressemble pas à une clé GitHub (elle commence par github_pat_)."); return; }
  const r = await fetch(`https://api.github.com/repos/${DEPOT}/actions/workflows/robot.yml`, { headers: { Authorization: "Bearer " + v, Accept: "application/vnd.github+json" } });
  if (!r.ok) { toast(`🔑 GitHub refuse cette clé (${r.status}). Vérifie qu'elle donne accès au dépôt bipbourse.`, 6000); return; }
  localStorage.setItem("bip-cle-github", v);
  toast("✅ Clé enregistrée. Tu peux lancer une vérification !");
  rendre();
}

// ================================================================ PAGE : Alertes
PAGES.alertes = () => {
  const f = etatUI.filtre;
  const liste = D.alertes.filter((a) => f === "tout" || a.type === f);
  const nbAchat = D.alertes.filter((a) => a.type === "achat" && a.date === aujourdhui()).length;
  let html = `<h1 class="titre-page">Alertes</h1>
    <p class="sous-titre">${nbAchat ? `<b class="lime">${nbAchat} achat${nbAchat > 1 ? "s" : ""} possible${nbAchat > 1 ? "s" : ""} aujourd'hui.</b> ` : ""}Le robot regarde toutes les 30 minutes pendant la séance. Dernière analyse : ${ilYa(D.etat?.derniere)}.</p>
    <div style="margin:-6px 0 14px">${boutonVerifier()}</div>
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
  let html = ongletsInfos("marche") + `<h1 class="titre-page">Marché du jour</h1><p class="sous-titre">Bourse de Paris · mis à jour ${ilYa(m?.maj)} · cours avec ~15 min de retard</p>`;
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
const seuilDe = (f) => f.seuil ?? SEUIL_FAVORI;
PAGES.suivies = () => {
  const fav = D.moi.favoris || [];
  const auj = aujourdhui();
  let html = `<h1 class="titre-page">Entreprises suivies</h1><p class="sous-titre">Le robot les surveille et te bipe si l'une bouge plus que ton seuil d'alerte (🔔).</p>`;
  const recherche = `<div class="carte"><label class="etiquette" for="recherche-suivies">Ajouter une entreprise</label>
      <input id="recherche-suivies" class="champ" placeholder="Nom ou symbole (ex. Airbus, MC.PA)" autocomplete="off" value="${esc(etatUI["recherche-suivies"] || "")}">
      <div id="recherche-suivies-res" class="resultats">${resultatsRecherche(etatUI["recherche-suivies"] || "", "suivre")}</div>
      <details style="margin-top:10px"><summary class="petit gris">Elle n'est pas dans la liste ?</summary>
        <p class="texte-aide">Tape son symbole Yahoo Finance (ex. <span class="mono">ALCJ.PA</span> pour une action de Paris). Le robot l'ajoutera à son prochain passage.</p>
        <div class="btn-groupe"><input id="symbole-perso" class="champ" style="flex:1;min-width:140px" placeholder="Symbole" autocapitalize="characters" autocomplete="off">
        <input id="nom-perso" class="champ" style="flex:1;min-width:140px" placeholder="Nom (facultatif)" autocomplete="off">
        <button class="btn" data-action="ajouter-symbole">Ajouter</button></div>
      </details></div>`;
  if (!fav.length) return html + recherche + `<div class="carte vide">Tu ne suis encore aucune entreprise. Cherche-en une ci-dessus.</div>`;
  // qui a dépassé son seuil aujourd'hui ?
  const fortes = fav.filter((f) => { const c = D.cours[f.s]; return seuilDe(f) && c?.var != null && c.date === auj && Math.abs(c.var) >= seuilDe(f); });
  if (fortes.length) {
    html += `<div class="carte fav-alerte"><div class="etiquette">⚡ Aujourd'hui</div><p style="margin:6px 0 0">${fortes.length > 1 ? `<b>${fortes.length} de tes actions</b> bougent plus que ton seuil :` : "Une de tes actions bouge plus que ton seuil :"} ${fortes.map((f) => `<a href="#fiche/${esc(f.s)}"><b>${esc(f.n)}</b> <span class="${coul(D.cours[f.s].var)}">${pct(D.cours[f.s].var)}</span></a>`).join(", ")}.</p></div>`;
  } else {
    html += `<div class="carte fav-calme"><span>😌</span><div class="petit">Aucune de tes actions suivies n'a dépassé son seuil aujourd'hui.</div></div>`;
  }
  html += `<div class="carte">` + fav.map((f) => {
    const c = D.cours[f.s];
    const seuil = seuilDe(f);
    let droite = '<span class="petit gris">en attente du robot…</span>', jaugeV = "";
    if (c?.erreur) droite = '<span class="petit rouge">symbole introuvable</span>';
    else if (c?.prix != null) {
      const sig = c.bas && c.prix < c.bas ? '<span class="pastille vert">🟢 signal</span> ' : c.rsi != null && c.rsi < 30 ? '<span class="pastille orange">survente</span> ' : "";
      droite = `${sig}<div class="chiffre">${nb(c.prix)} ${c.devise || dev(f.s)}</div><div class="chiffre ${coul(c.var)}">${pct(c.var)}</div>`;
      if (seuil) {
        const r = Math.min(1, Math.abs(c.var || 0) / seuil);
        jaugeV = `<div class="fav-jauge ${r >= 1 ? "plein" : ""}" title="Variation par rapport à ton seuil"><div class="${c.var >= 0 ? "h" : "b"}" style="width:${Math.round(r * 100)}%"></div></div>`;
      }
    }
    return `<div class="liste-ligne fav-ligne"><div data-action="ouvrir" data-v="#fiche/${esc(f.s)}" style="flex:1;min-width:0"><div class="nom">${esc(f.n)}</div><div class="petit gris">${esc(f.s)}</div>${jaugeV}</div>
      <button class="btn btn-petit fav-seuil ${seuil ? "" : "eteint"}" data-action="seuil-favori" data-v="${esc(f.s)}" aria-label="Seuil d'alerte">${seuil ? `🔔 ±${nb(seuil, 0)} %` : "🔕"}</button>
      <div style="text-align:right;min-width:86px" data-action="ouvrir" data-v="#fiche/${esc(f.s)}">${droite}</div></div>`;
  }).join("") + `</div><p class="petit gris">🔔 = ton seuil d'alerte. Le robot te bipe quand l'action monte ou baisse plus que ça dans la journée, puis à chaque palier (3 %, 6 %, 9 %…). Touche-le pour le changer.</p>` + recherche;
  return html;
};
function fenetreSeuil(sym) {
  const f = (D.moi.favoris || []).find((x) => x.s === sym);
  if (!f) return;
  const actuel = seuilDe(f);
  ouvrirFenetre(`<h3>🔔 Alerte pour ${esc(f.n)}</h3>
    <p>Le robot te bipe si ${esc(f.n)} monte ou baisse de plus de…</p>
    <div class="seuils">${[2, 3, 5, 8, 10].map((v) => `<button class="btn ${actuel === v ? "btn-lime" : ""}" data-action="choisir-seuil" data-v="${esc(sym)}" data-seuil="${v}">±${v} %</button>`).join("")}
      <button class="btn ${!actuel ? "btn-lime" : ""}" data-action="choisir-seuil" data-v="${esc(sym)}" data-seuil="0">🔕 Jamais</button></div>
    <p class="petit gris">Repère : une grande entreprise bouge en général de moins de 2 % par jour. ±3 % est un bon réglage pour commencer ; ±5 % ou plus pour les petites actions qui bougent beaucoup.</p>
    <div class="btn-groupe"><button class="btn" data-fermer>Fermer</button></div>`);
}
async function choisirSeuil(sym, v) {
  const fav = (D.moi.favoris || []).map((f) => f.s === sym ? { ...f, seuil: v } : f);
  await sauverMoi({ favoris: fav });
  fermerFenetre();
  toast(v ? `🔔 Alerte à ±${v} %` : "🔕 Plus d'alerte pour cette action");
}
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
    </div>${carteResume(sym, nom)}${(() => { const ev = (D.calendrier?.evenements || []).filter((e) => e.sym === sym && e.date >= aujourdhui()); return ev.length ? `<div class="carte"><div class="etiquette">📅 Prochains rendez-vous</div>${ev.slice(0, 3).map(ligneEvt).join("")}</div>` : ""; })()}`;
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
// ---------------------------------------------------------------- « Ce que fait l'entreprise »
const resumesWiki = {};
function carteResume(sym, nom) {
  const r = RESUMES[sym];
  if (r) return `<div class="carte resume"><div class="resume-tete"><span class="etiquette">🏢 Ce que fait l'entreprise</span><span class="pastille resume-secteur">${esc(r[0])}</span></div><p>${esc(r[1])}</p></div>`;
  // pas dans la liste : petit résumé Wikipédia (chargé une seule fois)
  const w = resumesWiki[sym];
  if (w === "en cours") return `<div class="carte resume"><span class="etiquette">🏢 Ce que fait l'entreprise</span><p class="gris">Recherche d'un résumé…</p></div>`;
  if (w === undefined) { chercherResumeWiki(sym, nom); return `<div class="carte resume"><span class="etiquette">🏢 Ce que fait l'entreprise</span><p class="gris">Recherche d'un résumé…</p></div>`; }
  if (!w) return "";
  return `<div class="carte resume"><span class="etiquette">🏢 Ce que fait l'entreprise</span><p>${esc(w.texte)}</p><p class="petit gris" style="margin:0">Source : <a href="${esc(w.lien)}" target="_blank" rel="noopener">Wikipédia</a></p></div>`;
}
async function chercherResumeWiki(sym, nom) {
  resumesWiki[sym] = "en cours";
  try {
    const url = "https://fr.wikipedia.org/w/api.php?action=query&format=json&origin=*&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exsentences=2&redirects=1&generator=search&gsrlimit=1&gsrsearch=" + encodeURIComponent(nom + " entreprise");
    const j = await (await fetch(url)).json();
    const page = Object.values(j?.query?.pages || {})[0];
    resumesWiki[sym] = page?.extract ? { texte: page.extract.slice(0, 400), lien: page.fullurl } : null;
  } catch { resumesWiki[sym] = null; }
  rafraichir();
}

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
const etapeNotif = (ok, texte, aide) => `<div class="etape-notif ${ok ? "ok" : ""}"><span>${ok ? "✅" : "○"}</span><div>${esc(texte)}${aide ? `<div class="petit gris">${esc(aide)}</div>` : ""}</div></div>`;
const NOTIF_SORTES = [["achat", "🟢 Alertes d'achat"], ["mouvement", "🟡 Gros mouvements (plus de 5 %)"], ["favori", "⭐ Mes actions suivies qui bougent fort"], ["calendrier", "📅 Résultats et dividendes de mes actions (le matin)"], ["actu", "📰 Une nouvelle importante sur mes actions"], ["brief", "☀️ Briefing du matin (vers 8 h 30)"]];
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
  const nbApp = D.etat?.appareils ? (D.etat.appareils[PID] || 0) : null;
  return `<h1 class="titre-page">Réglages</h1><p class="sous-titre">Connecté avec ${esc(D.utilisateur?.email)} · version ${VERSION_APPLI} · ${installee() ? "appli installée (plein écran)" : "ouverte dans le navigateur"}</p>
    ${carteThemes()}
    <div class="carte"><h3>🔔 Notifications sur cet appareil</h3>
      <div class="etapes-notif">
        ${etapeNotif(!estIOS || installee(), "BipBourse installée sur l'écran d'accueil", estIOS ? "Obligatoire sur iPhone" : "Pas nécessaire sur ordinateur")}
        ${etapeNotif(perm === "granted", "Notifications autorisées", perm === "denied" ? "Bloquées" : "")}
        ${etapeNotif(perm === "granted" && !!localStorage.getItem("bip-appareil"), "Appareil enregistré auprès du robot", "")}
      </div>
      ${etatNotif}
      ${nbApp != null ? `<p class="petit gris" style="margin:10px 0 0">📱 ${nbApp} appareil${nbApp > 1 ? "s reçoivent" : " reçoit"} tes bips (compté au dernier passage du robot).</p>` : ""}
      <div class="separateur"></div>
      <div class="etiquette" style="margin-bottom:4px">Ce que tu veux recevoir</div>
      ${NOTIF_SORTES.map(([k, t]) => `<label class="interrupteur"><span>${t}</span><input type="checkbox" data-notif="${k}" ${n[k] ? "checked" : ""}></label>`).join("")}
      <p class="texte-aide">Le robot regarde toutes les 30 minutes de 9 h à 17 h 45 (et le soir pour les actions américaines). Il bipe même quand l'appli est fermée.</p>
      <a class="btn btn-petit" href="#bips">🔔 Voir tous mes bips</a>
    </div>
    <div class="carte"><h3>🤖 Le robot</h3>
      <div class="ligne"><span class="gris">Dernière analyse</span><span>${ilYa(D.etat?.derniere)}</span></div>
      <div class="ligne"><span class="gris">Actions lues</span><span class="chiffre">${D.etat ? `${D.etat.lisibles}/${D.etat.total}` : "—"}</span></div>
      <p class="texte-aide">Il tourne tout seul sur GitHub, toutes les 30 minutes du lundi au vendredi de 9 h à 17 h 45, et une fois le soir pour les actions américaines. GitHub peut avoir du retard : le bouton « Vérifier maintenant » le lance tout de suite.</p></div>
    ${carteCleGithub()}
    <div class="carte"><h3>ℹ️ À savoir</h3>
      <p class="texte-aide">BipBourse analyse seulement : il n'achète rien, ne se connecte à aucun courtier et n'utilise jamais d'argent réel. Les cours gratuits ont environ 15 minutes de retard. Ce n'est pas un conseil en investissement.</p></div>
    <div class="carte"><button class="btn btn-rouge" data-action="deconnexion">Se déconnecter</button></div>`;
};

// ---------------------------------------------------------------- notifications push
async function enregistrementSW() {
  return navigator.serviceWorker.register("./firebase-messaging-sw.js", { scope: "./" });
}
// À chaque ouverture : vérifie que l'adresse de notification de cet appareil est toujours la bonne
// (l'iPhone la change parfois ; sans ça, les bips n'arriveraient plus).
async function rafraichirJeton(reg) {
  await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: CLE_WEB_PUSH, serviceWorkerRegistration: reg });
  if (!token) return;
  if (localStorage.getItem("bip-jeton") === token && localStorage.getItem("bip-appareil")) return;
  await enregistrerAppareil(token);
}
async function enregistrerAppareil(token) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const id = [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  const ancien = localStorage.getItem("bip-appareil");
  await setDoc(doc(db, "appareils", id), {
    token, cree: serverTimestamp(), profil: PID,
    appareil: estIOS ? (installee() ? "iPhone (appli)" : "iPhone (Safari)") : (navigator.userAgentData?.platform || navigator.platform || "Ordinateur"),
  });
  if (ancien && ancien !== id) deleteDoc(doc(db, "appareils", ancien)).catch(() => {});
  localStorage.setItem("bip-appareil", id);
  localStorage.setItem("bip-jeton", token);
}
async function activerNotifications() {
  if (!(await isSupported())) { toast("Cet appareil ne gère pas les notifications web."); return; }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") { toast("Notifications refusées."); rendre(); return; }
  const reg = await enregistrementSW();
  await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: CLE_WEB_PUSH, serviceWorkerRegistration: reg });
  if (!token) { toast("Impossible d'obtenir l'adresse de notification."); return; }
  await enregistrerAppareil(token);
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
    if (Notification.permission === "granted") {
      const reg = await enregistrementSW();
      rafraichirJeton(reg).catch((e) => console.warn(e));
    }
    onMessage(getMessaging(app), (m) => {
      const t = m.notification?.title || m.data?.titre || "BipBourse";
      const b = m.notification?.body || m.data?.texte || "";
      toast(`<b>${esc(t)}</b><br>${esc(b)}`, 7000);
    });
  } catch (e) { console.warn(e); }
}

// ================================================================ PAGE : Formation (cours, quiz, exercices, XP et grades)
// Progression rangée dans utilisateur/{profil}.academie, donc la même sur le Mac et l'iPhone.
//   l : leçons lues { "bourse_0": 1 }   q : meilleur score de chaque quiz { bourse: 4 }
//   ex : bonnes réponses par exercice { calcul, graph, vf }   exXp : XP gagnés en exercices
//   vfRecord : record du vrai/faux éclair   defi : { derniere, jours, serie, record, xp }
const F = { s: null, x: null, vf: null, lexique: "" };
const acad = () => D.moi.academie || {};
const tousModules = () => PARCOURS.flatMap((n, ni) => n.modules.map((m) => ({ ...m, ni })));
const moduleDe = (id) => tousModules().find((m) => m.id === id);
const melange = (a, alea = Math.random) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(alea() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const hasard = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const auPif = (arr) => arr[Math.floor(Math.random() * arr.length)];
const leconLue = (A, m, i) => !!A.l?.[`${m.id}_${i}`];
const quizReussi = (A, m) => (A.q?.[m.id] || 0) >= Math.ceil(m.quiz.length * 0.6);
const moduleFini = (A, m) => m.lecons.every((_, i) => leconLue(A, m, i)) && quizReussi(A, m);
const niveauFini = (A, n) => n.modules.every((m) => moduleFini(A, m));
const niveauOuvert = (A, ni) => ni === 0 || PARCOURS[ni - 1].modules.every((m) => quizReussi(A, m));

function xpAcad(A = acad()) {
  let xp = Object.keys(A.l || {}).length * 10;
  for (const n of PARCOURS) {
    for (const m of n.modules) {
      const best = A.q?.[m.id] || 0;
      xp += best * 10 + (best === m.quiz.length ? 25 : 0) + (moduleFini(A, m) ? 50 : 0);
    }
    if (niveauFini(A, n)) xp += 150;
  }
  return xp + (A.exXp || 0) + (A.defi?.xp || 0);
}
function gradeDe(xp) {
  let i = 0; while (i + 1 < GRADES.length && xp >= GRADES[i + 1][0]) i++;
  const [seuil, ico, nom] = GRADES[i], suivant = GRADES[i + 1];
  return { i, ico, nom, seuil, suivant: suivant ? suivant[0] : null, nomSuivant: suivant?.[2], icoSuivant: suivant?.[1],
    pct: suivant ? Math.round((xp - seuil) / (suivant[0] - seuil) * 100) : 100 };
}
function fusion(a, b) {
  const r = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) r[k] = v && typeof v === "object" && !Array.isArray(v) ? fusion(r[k], v) : v;
  return r;
}
// Enregistre la progression, puis fête les XP gagnés (et un éventuel nouveau grade)
function sauverAcad(chg) {
  const avant = xpAcad();
  D.moi.academie = fusion(D.moi.academie, chg);
  sauverMoi({ academie: chg }).catch((e) => toast("❌ " + esc(e.message || e)));
  const apres = xpAcad(), gagne = apres - avant;
  if (gagne > 0) {
    const ga = gradeDe(avant), gb = gradeDe(apres);
    if (gb.i > ga.i) {
      haptique("fort"); confettis();
      ouvrirFenetre(`<div class="centre grade-monte"><div class="grade-monte-ico">${gb.ico}</div><div class="etiquette">Nouveau grade !</div>
        <h2 style="margin:4px 0 6px">${esc(gb.nom)}</h2><p class="gris">Tu as maintenant ${apres} XP. ${gb.nomSuivant ? `Prochain grade : ${gb.icoSuivant} ${esc(gb.nomSuivant)} à ${gb.suivant} XP.` : "Tu as atteint le grade le plus haut. Respect !"}</p>
        <button class="btn btn-lime" data-fermer>Continuer</button></div>`);
    } else toast(`<span class="xp-gain">+${gagne} XP</span> ${gb.nomSuivant ? `· encore ${gb.suivant - apres} XP pour ${gb.icoSuivant} ${esc(gb.nomSuivant)}` : ""}`, 2200);
  }
  apresRendu.push(() => annoncerBadgesAcad());
  rendre();
}

function badgesAcad(A = acad()) {
  const ex = A.ex || {}, toutes = tousModules().every((m) => m.lecons.every((_, i) => leconLue(A, m, i)));
  const nomsNiv = ["Bases acquises", "Investisseur malin", "Analyste certifié", "Expert confirmé", "Maître de la bourse"];
  return [
    ["📖", "Première leçon", "Lire ta première leçon", Object.keys(A.l || {}).length >= 1],
    ["💯", "Sans faute", "Réussir un quiz à 100 %", tousModules().some((m) => (A.q?.[m.id] || 0) === m.quiz.length)],
    ...PARCOURS.map((n, i) => [n.ico, nomsNiv[i], `Terminer le niveau « ${n.nom} »`, niveauFini(A, n)]),
    ["🧮", "Calculatrice humaine", "50 calculs justes", (ex.calcul || 0) >= 50],
    ["👁️", "Œil de lynx", "30 graphiques bien lus", (ex.graph || 0) >= 30],
    ["⚡", "Éclair", "15 bonnes réponses au vrai ou faux éclair", (A.vfRecord || 0) >= 15],
    ["📅", "Régulier", "Défi du jour 7 jours de suite", (A.defi?.record || 0) >= 7],
    ["📚", "Rat de bibliothèque", "Lire toutes les leçons", toutes],
  ].map(([ico, nom, desc, ok]) => ({ ico, nom, desc, ok: !!ok }));
}
function annoncerBadgesAcad() {
  if (!D.moiOk) return;
  const cle = "bipbourse-badges-acad", vus = new Set(JSON.parse(localStorage.getItem(cle) || "null") || []);
  const premiereFois = !localStorage.getItem(cle);
  const nouveaux = badgesAcad().filter((b) => b.ok && !vus.has(b.nom));
  if (!nouveaux.length && !premiereFois) return;
  nouveaux.forEach((b) => vus.add(b.nom));
  localStorage.setItem(cle, JSON.stringify([...vus]));
  if (premiereFois || !nouveaux.length) return;
  setTimeout(() => { toast(`🏅 Nouveau badge : <b>${esc(nouveaux[0].ico + " " + nouveaux[0].nom)}</b>`, 4500); confettis(); }, 900);
}

// prochaine étape conseillée
function prochaineEtape(A) {
  for (const [ni, n] of PARCOURS.entries()) {
    if (!niveauOuvert(A, ni)) break;
    for (const m of n.modules) {
      const i = m.lecons.findIndex((_, k) => !leconLue(A, m, k));
      if (i >= 0) return { hash: `#formation/l/${m.id}/${i}`, texte: `${m.ico} ${m.titre} · leçon ${i + 1}`, ico: "📖" };
      if (!quizReussi(A, m)) return { hash: `#formation/q/${m.id}`, texte: `${m.ico} Quiz : ${m.titre}`, ico: "❓" };
    }
  }
  return null;
}
const jourDeLAnnee = () => { const a = aujourdhui(); return Math.floor((new Date(a) - new Date(a.slice(0, 4) + "-01-01")) / 864e5); };

PAGES.formation = (arg) => {
  const [vue, a1, a2] = (arg || "").split("/");
  if (vue === "m") return pageModule(a1);
  if (vue === "l") return pageLecon(a1, Number(a2) || 0);
  if (vue === "q") return pageQuiz(a1);
  if (vue === "defi") return pageDefi();
  if (vue === "exo") return pageExo(a1);
  if (vue === "lexique") return pageLexique();
  return pageFormation();
};
const retourFormation = (h = "#formation", t = "Formation") => `<a class="retour" href="${h}">‹ ${esc(t)}</a>`;

function carteGrade(A, compact = false) {
  const xp = xpAcad(A), g = gradeDe(xp);
  return `<div class="carte niveau-carte grade-carte">
    <div class="niveau-tete"><div class="niveau-ico">${g.ico}</div>
      <div style="flex:1"><div class="etiquette">Grade ${g.i + 1} / ${GRADES.length}</div><div class="niveau-nom">${esc(g.nom)}</div>
        <div class="xp-barre"><div style="width:${g.pct}%"></div></div>
        <div class="petit gris"><span class="chiffre">${xp} XP</span>${g.suivant ? ` · encore ${g.suivant - xp} XP pour ${g.icoSuivant} « ${esc(g.nomSuivant)} »` : " · grade maximum !"}</div></div>
      ${compact ? "" : `<div class="serie" title="Défis du jour de suite"><div class="serie-feu">🔥</div><div class="chiffre">${A.defi?.derniere === aujourdhui() || A.defi?.derniere === hierParis() ? (A.defi?.serie || 0) : 0}</div><div class="petit gris">défi${(A.defi?.serie || 0) > 1 ? "s" : ""}</div></div>`}
    </div></div>`;
}
const hierParis = () => new Date(Date.now() - 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

function pageFormation() {
  const A = acad();
  const nbLecons = tousModules().reduce((s, m) => s + m.lecons.length, 0), lues = Object.keys(A.l || {}).length;
  const nbQuiz = tousModules().length, reussis = tousModules().filter((m) => quizReussi(A, m)).length;
  const suite = prochaineEtape(A);
  const defiFait = A.defi?.derniere === aujourdhui();
  const [cit, auteur] = CITATIONS[jourDeLAnnee() % CITATIONS.length];
  let h = `<h1 class="titre-page">Formation</h1><p class="sous-titre">Apprends la bourse pas à pas : des leçons courtes, des quiz, des exercices. Chaque bonne réponse te fait gagner des XP et monter en grade.</p>
    ${carteGrade(A)}
    <div class="tuiles-formation">
      <div class="tuile"><div class="etiquette">Leçons</div><div class="tuile-val">${lues} / ${nbLecons}</div></div>
      <div class="tuile"><div class="etiquette">Quiz réussis</div><div class="tuile-val">${reussis} / ${nbQuiz}</div></div>
      <div class="tuile"><div class="etiquette">Exercices</div><div class="tuile-val">${Object.values(A.ex || {}).reduce((s, x) => s + x, 0)}</div></div>
    </div>
    <div class="grille-2">
      ${suite ? `<div class="carte carte-suite" data-action="ouvrir" data-v="${suite.hash}"><div class="etiquette">▶ Continuer</div><div class="suite-titre">${esc(suite.texte)}</div><div class="petit gris">Reprends là où tu t'es arrêté.</div></div>`
        : `<div class="carte carte-suite"><div class="etiquette">🎓 Parcours terminé</div><div class="suite-titre">Tu as tout appris !</div><div class="petit gris">Entretiens tes réflexes avec les exercices et le défi du jour.</div></div>`}
      <div class="carte carte-defi ${defiFait ? "fait" : ""}" data-action="${defiFait ? "" : "f-defi"}"><div class="etiquette">🎯 Défi du jour</div>
        <div class="suite-titre">${defiFait ? "✅ Fait aujourd'hui" : "5 questions · jusqu'à 70 XP"}</div>
        <div class="petit gris">${defiFait ? `Score : ${A.defi?.score ?? "—"} / 5. Reviens demain pour garder ta série 🔥` : "Un nouveau défi chaque jour. Enchaîne les jours pour faire grimper ta série."}</div></div>
    </div>
    <h2 class="titre-section">🏋️ S'entraîner</h2>
    <div class="exos">
      <div class="exo" data-action="ouvrir" data-v="#formation/exo/calcul"><div class="exo-ico">🧮</div><div class="exo-nom">Calcul express</div><div class="petit gris">Gains, PER, stop, frais… ${A.ex?.calcul || 0} justes</div></div>
      <div class="exo" data-action="ouvrir" data-v="#formation/exo/graph"><div class="exo-ico">🕯️</div><div class="exo-nom">Lis le graphique</div><div class="petit gris">Tendances et Bollinger · ${A.ex?.graph || 0} justes</div></div>
      <div class="exo" data-action="ouvrir" data-v="#formation/exo/vf"><div class="exo-ico">⚡</div><div class="exo-nom">Vrai ou faux éclair</div><div class="petit gris">60 secondes · record ${A.vfRecord || 0}</div></div>
      <div class="exo" data-action="ouvrir" data-v="#formation/lexique"><div class="exo-ico">📖</div><div class="exo-nom">Lexique</div><div class="petit gris">${LEXIQUE.length} mots de la bourse expliqués</div></div>
    </div>
    <h2 class="titre-section">🗺️ Le parcours</h2>`;
  PARCOURS.forEach((n, ni) => {
    const ouvert = niveauOuvert(A, ni), fini = niveauFini(A, n);
    const faits = n.modules.filter((m) => moduleFini(A, m)).length;
    h += `<div class="carte niveau-formation ${ouvert ? "" : "verrou"} ${fini ? "fini" : ""}">
      <div class="ligne"><div><div class="etiquette">Niveau ${ni + 1}${fini ? " · ✅ terminé (+150 XP)" : ""}</div><h3 style="margin:2px 0 2px">${n.ico} ${esc(n.nom)}</h3><div class="petit gris">${esc(n.desc)}</div></div>
        <div class="niv-compte">${ouvert ? `${faits}/${n.modules.length}` : "🔒"}</div></div>
      ${ouvert ? "" : `<div class="petit orange" style="margin-top:8px">Réussis tous les quiz du niveau ${ni} pour débloquer.</div>`}
      <div class="modules">${n.modules.map((m) => {
        const lu = m.lecons.filter((_, i) => leconLue(A, m, i)).length, best = A.q?.[m.id];
        const p = Math.round((lu + (quizReussi(A, m) ? 1 : 0)) / (m.lecons.length + 1) * 100);
        return `<div class="module ${moduleFini(A, m) ? "fini" : ""}" ${ouvert ? `data-action="ouvrir" data-v="#formation/m/${m.id}"` : ""}>
          <div class="module-ico">${moduleFini(A, m) ? "✅" : m.ico}</div>
          <div style="flex:1;min-width:0"><div class="module-titre">${esc(m.titre)}</div><div class="petit gris">${esc(m.resume)}</div>
            <div class="mini-barre"><div style="width:${p}%"></div></div>
            <div class="petit gris">${lu}/${m.lecons.length} leçons · quiz ${best != null ? `${best}/${m.quiz.length}` : "à faire"}</div></div></div>`;
      }).join("")}</div></div>`;
  });
  const badges = badgesAcad(A), nbOk = badges.filter((b) => b.ok).length;
  apresRendu.push(() => annoncerBadgesAcad());
  const xp = xpAcad(A), gi = gradeDe(xp).i;
  h += `<div class="carte citation"><div class="citation-texte">« ${esc(cit)} »</div><div class="petit gris">— ${esc(auteur)}</div></div>
    <div class="carte"><div class="ligne"><h3 style="margin:0">Badges de la Formation</h3><span class="petit gris">${nbOk} / ${badges.length}</span></div>
      <div class="badges">${badges.map((b) => `<div class="badge ${b.ok ? "ok" : ""}"><div class="badge-ico">${b.ok ? b.ico : "🔒"}</div><div class="badge-nom">${esc(b.nom)}</div><div class="badge-desc">${esc(b.desc)}</div></div>`).join("")}</div></div>
    <div class="carte"><h3>Les grades</h3><div class="grades">${GRADES.map(([s, ico, nom], i) => `<div class="grade ${i < gi ? "passe" : i === gi ? "actuel" : ""}"><span class="grade-ico">${ico}</span><span class="grade-nom">${esc(nom)}</span><span class="chiffre petit gris">${s} XP</span></div>`).join("")}</div>
      <p class="petit gris" style="margin:12px 0 0">Comment gagner des XP : leçon lue +10 · bonne réponse à un quiz +10 · quiz parfait +25 · module terminé +50 · niveau terminé +150 · défi du jour jusqu'à +70 · exercices +3 à +10.</p></div>`;
  return h;
}

function pageModule(id) {
  const m = moduleDe(id), A = acad();
  if (!m || !niveauOuvert(A, m.ni)) return retourFormation() + `<div class="carte vide">Ce module est encore verrouillé.</div>`;
  const best = A.q?.[m.id];
  return `${retourFormation()}<h1 class="titre-page">${m.ico} ${esc(m.titre)}</h1><p class="sous-titre">Niveau ${m.ni + 1} · ${esc(PARCOURS[m.ni].nom)} — ${esc(m.resume)}</p>
    <div class="carte">${m.lecons.map((l, i) => `<div class="liste-ligne" data-action="ouvrir" data-v="#formation/l/${m.id}/${i}">
      <div style="display:flex;gap:12px;align-items:center"><span class="pastille-lecon ${leconLue(A, m, i) ? "ok" : ""}">${leconLue(A, m, i) ? "✓" : i + 1}</span><div><div class="nom">${esc(l.t)}</div><div class="petit gris">${leconLue(A, m, i) ? "Lue · +10 XP" : "+10 XP"}</div></div></div><span class="gris">›</span></div>`).join("")}
      <div class="liste-ligne" data-action="f-quiz" data-v="${m.id}"><div style="display:flex;gap:12px;align-items:center"><span class="pastille-lecon quiz ${quizReussi(A, m) ? "ok" : ""}">${quizReussi(A, m) ? "✓" : "?"}</span><div><div class="nom">Quiz du module</div><div class="petit gris">${m.quiz.length} questions · ${best != null ? `meilleur score ${best}/${m.quiz.length}` : `réussi à partir de ${Math.ceil(m.quiz.length * 0.6)} bonnes réponses`}</div></div></div><span class="gris">›</span></div></div>`;
}

function pageLecon(id, i) {
  const m = moduleDe(id), A = acad();
  if (!m || !niveauOuvert(A, m.ni) || !m.lecons[i]) return retourFormation() + `<div class="carte vide">Leçon introuvable.</div>`;
  const l = m.lecons[i], lu = leconLue(A, m, i), dernier = i === m.lecons.length - 1;
  return `${retourFormation(`#formation/m/${m.id}`, m.titre)}
    <div class="lecon-points">${m.lecons.map((_, k) => `<i class="${k === i ? "ici" : leconLue(A, m, k) ? "ok" : ""}"></i>`).join("")}</div>
    <div class="etiquette">${m.ico} ${esc(m.titre)} · leçon ${i + 1} / ${m.lecons.length}</div>
    <h1 class="titre-lecon">${esc(l.t)}</h1>
    <div class="carte lecon-texte">${l.c}</div>
    <div class="carte a-retenir"><div class="etiquette">📌 À retenir</div><ul>${l.k.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>
    ${l.ex ? `<div class="carte exemple"><div class="etiquette">💡 Exemple</div><p>${esc(l.ex)}</p></div>` : ""}
    <div class="btn-groupe lecon-boutons">
      ${i > 0 ? `<button class="btn" data-action="ouvrir" data-v="#formation/l/${m.id}/${i - 1}">‹ Précédente</button>` : ""}
      <button class="btn btn-lime" data-action="f-lu" data-v="${m.id}/${i}">${lu ? "" : "✓ J'ai compris · +10 XP · "}${dernier ? "Passer au quiz ›" : "Leçon suivante ›"}</button>
    </div>`;
}

// ---------- quiz de module et défi du jour : même moteur
function preparerQuestion(q, alea = Math.random) {
  const ordre = melange(q.choix.map((t, i) => ({ t, ok: i === q.b })), alea);
  return { q: q.q, choix: ordre, e: q.e };
}
function demarrerQuiz(id) {
  const m = moduleDe(id);
  F.s = { type: "quiz", id, titre: m.titre, ico: m.ico, qs: melange(m.quiz).map((q) => preparerQuestion(q)), i: 0, score: 0, rep: null, fini: false };
  location.hash = `#formation/q/${id}`;
  if (routeActuelle().arg === `q/${id}`) rendre();
}
function demarrerDefi() {
  const A = acad(), auj = aujourdhui();
  if (A.defi?.derniere === auj) { toast("Défi déjà fait aujourd'hui. Reviens demain !"); return; }
  // tirage fixe pour la journée, parmi les niveaux débloqués + vrai/faux
  let g = Number(auj.replaceAll("-", "")) % 233280;
  const alea = () => (g = (g * 9301 + 49297) % 233280) / 233280;
  const pool = PARCOURS.flatMap((n, ni) => niveauOuvert(A, ni) ? n.modules.flatMap((m) => m.quiz) : []);
  const vf = VRAI_FAUX.map(([t, v, e]) => ({ q: "Vrai ou faux : " + t, choix: ["Vrai", "Faux"], b: v ? 0 : 1, e }));
  const qs = [...melange(pool, alea).slice(0, 3), ...melange(vf, alea).slice(0, 2)];
  F.s = { type: "defi", titre: "Défi du jour", ico: "🎯", qs: melange(qs, alea).map((q) => q.choix.length === 2 ? { q: q.q, choix: q.choix.map((t, i) => ({ t, ok: i === q.b })), e: q.e } : preparerQuestion(q, alea)), i: 0, score: 0, rep: null, fini: false };
  location.hash = "#formation/defi";
  if (routeActuelle().arg === "defi") rendre();
}
function blocQuestionSession(s, actRep, actSuiv) {
  const q = s.qs ? s.qs[s.i] : s.q;
  const ok = s.rep != null && q.choix[s.rep].ok;
  return `<div class="carte question-carte">
    ${q.svg || ""}
    <div class="question">${esc(q.q)}</div>
    <div class="choix ${q.choix.length === 2 ? "choix-2" : ""}">${q.choix.map((c, k) => {
      const cls = s.rep == null ? "" : c.ok ? "bon" : k === s.rep ? "faux" : "eteint";
      return `<button class="btn choix-btn ${cls}" ${s.rep == null ? `data-action="${actRep}" data-v="${k}"` : "disabled"}>${esc(c.t)}</button>`;
    }).join("")}</div>
    ${s.rep != null ? `<div class="correction ${ok ? "ok" : "ko"}"><b>${ok ? auPif(["✅ Bravo !", "✅ Exact !", "✅ Parfait !", "✅ Bien vu !"]) : "❌ Pas tout à fait."}</b> ${esc(q.e)}</div>
      <button class="btn btn-lime btn-suivant" data-action="${actSuiv}">${s.qs && s.i === s.qs.length - 1 ? "Voir mon résultat ›" : "Question suivante ›"}</button>` : ""}
  </div>`;
}
function pageQuiz(id) {
  const m = moduleDe(id);
  if (!m || !niveauOuvert(acad(), m.ni)) return retourFormation() + `<div class="carte vide">Ce quiz est encore verrouillé.</div>`;
  if (!F.s || F.s.type !== "quiz" || F.s.id !== id) { demarrerQuizSilencieux(id); }
  return pageSession(F.s, `#formation/m/${id}`, m.titre);
}
function demarrerQuizSilencieux(id) {
  const m = moduleDe(id);
  F.s = { type: "quiz", id, titre: m.titre, ico: m.ico, qs: melange(m.quiz).map((q) => preparerQuestion(q)), i: 0, score: 0, rep: null, fini: false };
}
function pageDefi() {
  if (!F.s || F.s.type !== "defi") {
    const A = acad();
    return `${retourFormation()}<h1 class="titre-page">🎯 Défi du jour</h1><div class="carte centre">${A.defi?.derniere === aujourdhui() ? `<p>✅ Tu as déjà relevé le défi aujourd'hui (${A.defi?.score ?? "—"} / 5).</p><p class="gris">Reviens demain pour garder ta série !</p>` : `<p>5 questions tirées de tout ce que tu as débloqué.</p><button class="btn btn-lime" data-action="f-defi">C'est parti !</button>`}</div>`;
  }
  return pageSession(F.s, "#formation", "Formation");
}
function pageSession(s, retourH, retourT) {
  if (s.fini) {
    const total = s.qs.length, parfait = s.score === total;
    const reussi = s.score >= Math.ceil(total * 0.6);
    return `${retourFormation(retourH, retourT)}<div class="carte centre resultat ${parfait ? "parfait" : ""}">
      <div class="resultat-ico">${parfait ? "🏆" : reussi ? "🎉" : "💪"}</div>
      <div class="etiquette">${esc(s.titre)}</div>
      <div class="gros-chiffre">${s.score} / ${total}</div>
      <p>${parfait ? "Sans faute ! Tu maîtrises le sujet." : reussi ? (s.type === "quiz" ? "Quiz réussi ! Le module avance." : "Beau score !") : (s.type === "quiz" ? `Il faut ${Math.ceil(total * 0.6)} bonnes réponses pour réussir. Relis les leçons et réessaie, tu vas y arriver.` : "Continue à t'entraîner, ça viendra !")}</p>
      ${s.xpGagne ? `<p class="xp-gain gros">+${s.xpGagne} XP</p>` : s.type === "quiz" ? `<p class="petit gris">Pas de nouveaux XP : il faut battre ton meilleur score (${acad().q?.[s.id] ?? 0}/${total}).</p>` : ""}
      <div class="btn-groupe" style="justify-content:center">
        ${s.type === "quiz" ? `<button class="btn" data-action="f-quiz" data-v="${s.id}">↺ Recommencer</button>` : ""}
        <button class="btn btn-lime" data-action="ouvrir" data-v="#formation">Retour à la Formation</button>
      </div></div>`;
  }
  return `${retourFormation(retourH, retourT)}
    <div class="ligne"><div class="etiquette">${s.ico} ${esc(s.titre)} · question ${s.i + 1} / ${s.qs.length}</div><div class="chiffre petit">✅ ${s.score}</div></div>
    <div class="quiz-progres">${s.qs.map((_, k) => `<i class="${k < s.i ? "fait" : k === s.i ? "ici" : ""}"></i>`).join("")}</div>
    ${blocQuestionSession(s, "f-rep", "f-suiv")}`;
}
function finirSession(s) {
  s.fini = true;
  const A = acad();
  if (s.type === "quiz") {
    const avant = A.q?.[s.id] || 0;
    if (s.score > avant) { const chg = { q: { [s.id]: s.score } }; s.xpGagne = xpAcad(fusion(A, chg)) - xpAcad(A); sauverAcad(chg); }
    else rendre();
    if (s.score === s.qs.length) confettis();
  } else if (s.type === "defi") {
    const auj = aujourdhui(), d = A.defi || {};
    const serie = d.derniere === hierParis() ? (d.serie || 0) + 1 : 1;
    const gain = 20 + s.score * 10;
    s.xpGagne = gain;
    sauverAcad({ defi: { derniere: auj, score: s.score, jours: (d.jours || 0) + 1, serie, record: Math.max(serie, d.record || 0), xp: (d.xp || 0) + gain } });
    if (s.score === s.qs.length) confettis();
  }
}

// ---------- exercices
function questionChiffres(q, bonne, fausses, fmt, e) {
  const vus = new Set(), choix = [];
  const ajoute = (v, ok) => { if (v == null || !isFinite(v)) return; const t = fmt(v); if (vus.has(t)) return; vus.add(t); choix.push({ t, ok }); };
  ajoute(bonne, true);
  fausses.forEach((f) => { if (choix.length < 4) ajoute(f, false); });
  for (let k = 1; choix.length < 4 && k < 30; k++) ajoute(bonne * (1 + (k % 2 ? 1 : -1) * 0.15 * Math.ceil(k / 2)), false);
  return { q, choix: melange(choix), e };
}
const eur = (v) => nb(v) + " €";
const pc1 = (v) => nb(v, 1) + " %";
const GEN_CALCUL = [
  () => { const a = hasard(10, 150), p = auPif([-30, -20, -15, -10, -5, 5, 10, 15, 20, 25, 40]), b = Math.round(a * (1 + p / 100) * 100) / 100, r = (b - a) / a * 100;
    return questionChiffres(`Tu achètes à ${eur(a)} et tu revends à ${eur(b)}. Quel est ton gain (ou ta perte) en % ?`, r, [(b - a) / b * 100, -r, r * 2], (v) => pct(v, 1), `(${nb(b)} − ${nb(a)}) ÷ ${nb(a)} × 100 = ${pct(r, 1)}. On divise toujours par le prix d'achat.`); },
  () => { const x = auPif([10, 20, 25, 30, 40, 50, 60, 75, 80]), r = x / (100 - x) * 100;
    return questionChiffres(`Une action perd ${x} %. Quelle hausse lui faut-il pour revenir à son prix de départ ?`, r, [x, x * 1.5, x / 2], (v) => "+" + nb(v, 1) + " %", `Après −${x} %, il reste ${100 - x} % du prix. Il faut ${x} ÷ ${100 - x} × 100 = +${nb(r, 1)} % pour revenir.`); },
  () => { const bpa = hasard(2, 9), per = hasard(8, 35), prix = bpa * per;
    return questionChiffres(`Une action vaut ${eur(prix)} et son bénéfice par action est de ${eur(bpa)}. Quel est son PER ?`, per, [bpa / prix * 100, per + hasard(3, 8), Math.max(1, per - hasard(3, 6))], (v) => nb(v, 1), `PER = prix ÷ bénéfice par action = ${nb(prix)} ÷ ${nb(bpa)} = ${per}.`); },
  () => { const div = auPif([1, 1.5, 2, 2.5, 3, 4, 5]), prix = hasard(25, 120), r = div / prix * 100;
    return questionChiffres(`Dividende de ${eur(div)} par an, action à ${eur(prix)}. Quel est le rendement ?`, r, [prix / div, r * 2, div], pc1, `Rendement = dividende ÷ prix × 100 = ${nb(div)} ÷ ${nb(prix)} × 100 = ${nb(r, 1)} %.`); },
  () => { const t = auPif([2, 3, 4, 6, 8, 9, 12]), r = 72 / t;
    return questionChiffres(`Avec la règle de 72, en combien d'années ton argent double-t-il à ${t} % par an ?`, r, [100 / t, r * 2, t * 2], (v) => nb(v, 1) + " ans", `72 ÷ ${t} = ${nb(r, 1)} ans.`); },
  () => { const m = auPif([10, 20, 25, 50, 100, 200, 500]), r = 2 / m * 100;
    return questionChiffres(`Frais de 1 € par ordre. Tu achètes puis revends pour ${eur(m)}. Combien de % les frais te coûtent-ils au total ?`, r, [1 / m * 100, r * 10, r / 10], (v) => nb(v, v < 1 ? 2 : 1) + " %", `Un aller-retour = 2 ordres = 2 €. 2 ÷ ${m} × 100 = ${nb(r, r < 1 ? 2 : 1)} %. Sur de petits montants, les frais pèsent lourd.`); },
  () => { const a = hasard(20, 180), r = a * 0.92;
    return questionChiffres(`Le robot achète à ${eur(a)}. À quel prix son stop de protection (−8 %) se déclenche-t-il ?`, r, [a * 0.8, a - 8, a * 1.08], eur, `${nb(a)} × 0,92 = ${eur(r)}.`); },
  () => { const a = hasard(20, 120), mt = hasard(10, 40), haut = Math.round(a * (1 + mt / 100) * 100) / 100, r = haut * 0.85;
    return questionChiffres(`Achat à ${eur(a)}. Le prix monte jusqu'à ${eur(haut)}. Où se trouve le stop suiveur à −15 % ?`, r, [a * 0.85, haut * 0.92, a * 0.92], eur, `Le stop suiveur part du plus haut : ${nb(haut)} × 0,85 = ${eur(r)}.`); },
  () => { const c = auPif([500, 1000, 2000, 5000]), rq = auPif([1, 2]), st = auPif([4, 5, 8, 10]), r = c * rq / st;
    return questionChiffres(`Capital de ${eur(c)}. Tu acceptes de risquer ${rq} % par position, avec un stop à −${st} %. Combien peux-tu investir au maximum ?`, r, [c * rq / 100, c * st / 100, r / 2], eur, `Risque accepté = ${rq} % × ${nb(c, 0)} = ${eur(c * rq / 100)}. Montant = ${eur(c * rq / 100)} ÷ ${st} % = ${eur(r)}.`); },
  () => { const p = hasard(10, 250), mil = auPif([50, 100, 200, 400, 1000]), r = p * mil / 1000;
    return questionChiffres(`Action à ${eur(p)}, ${mil} millions d'actions. Quelle est la capitalisation ?`, r, [r * 10, r / 10, r * 100], (v) => nb(v, v < 10 ? 2 : 1) + " Md€", `${nb(p)} € × ${mil} millions = ${nb(r, 1)} milliards d'euros.`); },
  () => { const t = auPif([5, 7, 8, 10]), n = auPif([2, 3, 5]), r = 1000 * (1 + t / 100) ** n;
    return questionChiffres(`1 000 € placés à ${t} % par an, gains réinvestis. Combien après ${n} ans ?`, r, [1000 * (1 + t * n / 100), 1000 + t * n, r * 1.1], eur, `Intérêts composés : 1 000 × 1,${String(t).padStart(2, "0")}^${n} = ${eur(r)}. Les gains produisent eux aussi des gains.`); },
  () => { const p = auPif([40, 50, 60]), g = auPif([20, 30, 40]), l = auPif([10, 15, 20]), r = p / 100 * g - (1 - p / 100) * l;
    return questionChiffres(`Une stratégie gagne ${p} % du temps (+${g} € en moyenne) et perd ${100 - p} % du temps (−${l} € en moyenne). Espérance par trade ?`, r, [g - l, p / 100 * g, -r], (v) => signe(v), `${p} % × ${g} − ${100 - p} % × ${l} = ${signe(r)} par trade.`); },
  () => { const ca = auPif([100, 200, 400, 500, 800]), b = Math.round(ca * auPif([5, 8, 10, 12, 15, 20, 25]) / 100), r = b / ca * 100;
    return questionChiffres(`Chiffre d'affaires de ${ca} M€, bénéfice net de ${b} M€. Quelle est la marge nette ?`, r, [ca / b, r * 2, 100 - r], pc1, `Marge = bénéfice ÷ chiffre d'affaires = ${b} ÷ ${ca} = ${nb(r, 1)} %.`); },
];

function serieGraph(n, depart, derive, bruit, rappel = 0) {
  const c = [depart];
  for (let i = 1; i < n; i++) { const p = c[i - 1]; c.push(p * (1 + derive + (Math.random() - 0.5) * 2 * bruit + rappel * (depart - p) / p)); }
  return c;
}
function bougies(closes) {
  return closes.map((cl, i) => {
    const o = i ? closes[i - 1] * (1 + (Math.random() - 0.5) * 0.006) : cl * 0.995;
    return { o, c: cl, h: Math.max(o, cl) * (1 + Math.random() * 0.008), l: Math.min(o, cl) * (1 - Math.random() * 0.008) };
  });
}
function svgBougies(bg, bandes) {
  const W = 340, H = 170, m = 8, n = bg.length;
  const vals = bg.flatMap((b) => [b.h, b.l]).concat(bandes ? [...bandes.h, ...bandes.b].filter((x) => x != null) : []);
  const min = Math.min(...vals), max = Math.max(...vals);
  const X = (i) => m + (i + 0.5) * (W - 2 * m) / n, Y = (v) => m + (1 - (v - min) / (max - min)) * (H - 2 * m), w = Math.max(2, (W - 2 * m) / n * 0.62);
  let s = `<svg class="graph-exo" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Graphique d'exercice">`;
  if (bandes) {
    const ch = (arr) => arr.map((v, i) => v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean);
    const h = ch(bandes.h), b = ch(bandes.b);
    s += `<path d="M${h.join("L")}L${[...b].reverse().join("L")}Z" fill="#fff" fill-opacity=".06"/><path d="M${h.join("L")}" fill="none" stroke="#8a8a96" stroke-width="1"/><path d="M${b.join("L")}" fill="none" stroke="#8a8a96" stroke-width="1"/><path d="M${ch(bandes.m).join("L")}" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.2" stroke-dasharray="4 3"/>`;
  }
  bg.forEach((b, i) => {
    const coulB = b.c >= b.o ? "var(--hausse)" : "var(--rouge)";
    s += `<line x1="${X(i)}" x2="${X(i)}" y1="${Y(b.h)}" y2="${Y(b.l)}" style="stroke:${coulB}" stroke-width="1"/><rect x="${X(i) - w / 2}" y="${Y(Math.max(b.o, b.c))}" width="${w}" height="${Math.max(1.2, Math.abs(Y(b.o) - Y(b.c)))}" style="fill:${coulB}" rx="1"/>`;
  });
  return s + `</svg>${bandes ? `<div class="petit gris legende-exo">Pointillés : moyenne 20 jours · traits gris : bandes de Bollinger</div>` : ""}`;
}
function questionGraph() {
  const type = auPif(["tendance", "tendance", "bollinger", "robot"]);
  if (type === "tendance") {
    const sc = auPif(["haus", "bais", "lat"]);
    let cl, ok = false;
    for (let t = 0; t < 60 && !ok; t++) {
      cl = sc === "haus" ? serieGraph(40, 50, 0.007, 0.014) : sc === "bais" ? serieGraph(40, 50, -0.007, 0.014) : serieGraph(40, 50, 0, 0.009, 0.2);
      const ch = cl.at(-1) / cl[0] - 1;
      ok = sc === "haus" ? ch > 0.18 : sc === "bais" ? ch < -0.16 : Math.abs(ch) < 0.03 && Math.max(...cl) / Math.min(...cl) < 1.12;
    }
    const noms = { haus: "Haussière", bais: "Baissière", lat: "Latérale (sans direction)" };
    const expl = { haus: "Les sommets et les creux sont de plus en plus hauts : la tendance est haussière.", bais: "Les sommets et les creux sont de plus en plus bas : la tendance est baissière.", lat: "Le prix fait des allers-retours entre deux niveaux sans vraie direction : c'est une tendance latérale." };
    return { q: "Quelle est la tendance de ce graphique ?", svg: svgBougies(bougies(cl)), choix: ["haus", "bais", "lat"].map((k) => ({ t: noms[k], ok: k === sc })), e: expl[sc] };
  }
  const sc = auPif(["sous", "sous", "entre", "dessus"]);
  let cl = serieGraph(56, 50, 0, 0.012, 0.12);
  if (sc === "sous") { const k = hasard(2, 3); for (let i = cl.length - k; i < cl.length; i++) cl[i] = cl[i - 1] * (1 - 0.028 - Math.random() * 0.02); }
  if (sc === "dessus") { const k = hasard(2, 3); for (let i = cl.length - k; i < cl.length; i++) cl[i] = cl[i - 1] * (1 + 0.028 + Math.random() * 0.02); }
  const bd = bollingerSerie(cl), der = cl.at(-1), bas = bd.b.at(-1), haut = bd.h.at(-1);
  const pos = der < bas ? "sous" : der > haut ? "dessus" : "entre";
  const vue = (arr) => arr.slice(16);
  const svg = svgBougies(bougies(cl).slice(16), { m: vue(bd.m), h: vue(bd.h), b: vue(bd.b) });
  if (type === "robot") {
    const alerte = pos === "sous";
    return { q: "Le robot BipBourse lancerait-il une alerte d'achat sur la dernière bougie ?", svg, choix: [{ t: "Oui, alerte d'achat", ok: alerte }, { t: "Non, pas d'alerte", ok: !alerte }],
      e: alerte ? "Le dernier prix est passé sous la bande de Bollinger basse : c'est exactement le signal du robot (avant de vérifier l'actualité)." : `Le dernier prix est ${pos === "dessus" ? "au-dessus de la bande haute" : "entre les deux bandes"}. Le robot n'achète que sous la bande basse.` };
  }
  const noms = { sous: "Sous la bande basse", entre: "Entre les deux bandes", dessus: "Au-dessus de la bande haute" };
  return { q: "Où se trouve le dernier prix par rapport aux bandes de Bollinger ?", svg, choix: ["sous", "entre", "dessus"].map((k) => ({ t: noms[k], ok: k === pos })),
    e: { sous: "Il est passé sous la bande basse : un prix anormalement bas par rapport à son habitude récente. C'est le signal d'achat du robot.", entre: "Il reste entre les deux bandes : rien d'anormal, c'est là que le prix passe la plupart du temps.", dessus: "Il dépasse la bande haute : le prix est monté anormalement vite. Le RSI serait sûrement en surachat." }[pos] };
}
function nouvelleQuestionExo(type) { return type === "calcul" ? auPif(GEN_CALCUL)() : questionGraph(); }

function pageExo(type) {
  if (type === "vf") return pageVraiFaux();
  if (!["calcul", "graph"].includes(type)) return pageFormation();
  if (!F.x || F.x.type !== type) F.x = { type, q: nouvelleQuestionExo(type), rep: null, score: 0, total: 0, combo: 0, xp: 0 };
  const x = F.x, A = acad();
  const titre = type === "calcul" ? "🧮 Calcul express" : "🕯️ Lis le graphique";
  return `${retourFormation()}<h1 class="titre-page">${titre}</h1>
    <p class="sous-titre">${type === "calcul" ? "Des calculs de vrai investisseur, à faire de tête (ou avec la calculatrice). +5 XP par bonne réponse, +5 bonus tous les 5 d'affilée." : "Des graphiques inventés, comme dans la vraie vie. +5 XP par bonne réponse, +5 bonus tous les 5 d'affilée."}</p>
    <div class="tuiles-formation">
      <div class="tuile"><div class="etiquette">Cette session</div><div class="tuile-val">${x.score} / ${x.total}</div></div>
      <div class="tuile"><div class="etiquette">Combo</div><div class="tuile-val">${x.combo ? "🔥 " + x.combo : "0"}</div></div>
      <div class="tuile"><div class="etiquette">Total justes</div><div class="tuile-val">${A.ex?.[type] || 0}</div></div>
    </div>
    ${blocQuestionSession(x, "f-x-rep", "f-x-suiv")}`;
}

function pageVraiFaux() {
  const v = F.vf, A = acad();
  if (!v || v.etat === "pret") {
    return `${retourFormation()}<h1 class="titre-page">⚡ Vrai ou faux éclair</h1><p class="sous-titre">60 secondes pour répondre à un maximum d'affirmations. +3 XP par bonne réponse.</p>
      <div class="carte centre"><div class="resultat-ico">⏱️</div><p>Ton record : <b class="chiffre">${A.vfRecord || 0}</b></p><button class="btn btn-lime btn-large" data-action="f-vf-go">Lancer le chrono</button></div>`;
  }
  if (v.etat === "fini") {
    return `${retourFormation()}<h1 class="titre-page">⚡ Vrai ou faux éclair</h1><div class="carte centre resultat ${v.record ? "parfait" : ""}">
      <div class="resultat-ico">${v.record ? "🏆" : "⏱️"}</div><div class="etiquette">Temps écoulé</div><div class="gros-chiffre">${v.score} bonne${v.score > 1 ? "s" : ""} réponse${v.score > 1 ? "s" : ""}</div>
      <p class="gris">${v.faux} erreur${v.faux > 1 ? "s" : ""}${v.record ? " · 🎉 Nouveau record !" : ` · record : ${A.vfRecord || 0}`}</p>
      ${v.score ? `<p class="xp-gain gros">+${v.score * 3} XP</p>` : ""}
      ${v.erreurs.length ? `<div class="erreurs-vf">${v.erreurs.slice(0, 6).map(([t, ok, e]) => `<div class="petit"><b>${ok ? "VRAI" : "FAUX"}</b> · ${esc(t)}<div class="gris">${esc(e)}</div></div>`).join("")}</div>` : ""}
      <div class="btn-groupe" style="justify-content:center"><button class="btn btn-lime" data-action="f-vf-go">↺ Rejouer</button><button class="btn" data-action="ouvrir" data-v="#formation">Retour</button></div></div>`;
  }
  const [t] = v.liste[v.i];
  const reste = Math.max(0, Math.ceil((v.fin - Date.now()) / 1000));
  return `${retourFormation()}<div class="ligne"><div class="etiquette">⚡ Vrai ou faux éclair</div><div class="chiffre">✅ ${v.score}</div></div>
    <div class="chrono"><div id="chrono-barre" style="width:${reste / 60 * 100}%"></div></div><div class="centre chiffre petit" id="chrono-txt">${reste} s</div>
    <div class="carte question-carte"><div class="question vf-question">${esc(t)}</div>
      <div class="choix choix-2"><button class="btn choix-btn vf-vrai" data-action="f-vf" data-v="1">👍 Vrai</button><button class="btn choix-btn vf-faux" data-action="f-vf" data-v="0">👎 Faux</button></div>
      ${v.dernier ? `<div class="correction ${v.dernier.ok ? "ok" : "ko"} petit"><div class="gris">Question précédente : « ${esc(v.dernier.t)} »</div>${v.dernier.ok ? "✅" : "❌"} ${esc(v.dernier.e)}</div>` : ""}</div>`;
}
function lancerVraiFaux() {
  clearInterval(F.vfMinuteur);
  F.vf = { etat: "jeu", liste: melange(VRAI_FAUX), i: 0, score: 0, faux: 0, erreurs: [], fin: Date.now() + 60000, dernier: null };
  F.vfMinuteur = setInterval(() => {
    const v = F.vf;
    if (!v || v.etat !== "jeu") { clearInterval(F.vfMinuteur); return; }
    const reste = Math.max(0, (v.fin - Date.now()) / 1000);
    const b = document.getElementById("chrono-barre"), t = document.getElementById("chrono-txt");
    if (b) b.style.width = reste / 60 * 100 + "%";
    if (t) t.textContent = Math.ceil(reste) + " s";
    if (reste <= 0) finirVraiFaux();
  }, 250);
  rendre();
}
function finirVraiFaux() {
  clearInterval(F.vfMinuteur);
  const v = F.vf, A = acad();
  v.etat = "fini";
  v.record = v.score > (A.vfRecord || 0);
  const chg = {};
  if (v.score) { chg.exXp = (A.exXp || 0) + v.score * 3; chg.ex = { vf: (A.ex?.vf || 0) + v.score }; }
  if (v.record) chg.vfRecord = v.score;
  if (v.record && v.score >= 5) confettis();
  if (Object.keys(chg).length) sauverAcad(chg); else rendre();
}

function pageLexique() {
  return `${retourFormation()}<h1 class="titre-page">📖 Lexique</h1><p class="sous-titre">Les ${LEXIQUE.length} mots de la bourse à connaître, expliqués simplement.</p>
    <input id="recherche-lexique" class="champ" placeholder="Chercher un mot (PER, ETF, dividende…)" autocomplete="off" value="${esc(F.lexique)}">
    <div id="recherche-lexique-res">${resultatsLexique(F.lexique)}</div>`;
}
function resultatsLexique(t) {
  const s = (t || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const norm = (x) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const liste = LEXIQUE.filter(([m, d]) => !s || norm(m).includes(s) || norm(d).includes(s));
  if (!liste.length) return `<div class="carte vide petit">Aucun mot trouvé.</div>`;
  let lettre = "";
  return `<div class="carte lexique">${liste.map(([m, d]) => {
    const l = norm(m)[0].toUpperCase(), titre = l !== lettre && !s ? `<div class="lexique-lettre">${l}</div>` : "";
    lettre = l;
    return `${titre}<div class="lexique-mot"><b>${esc(m)}</b><div class="gris">${esc(d)}</div></div>`;
  }).join("")}</div>`;
}

// actions de la Formation (appelées par la délégation de clics)
function actionFormation(a, v) {
  const A = acad();
  if (a === "f-lu") {
    const [id, i] = v.split("/"), m = moduleDe(id), k = Number(i);
    const suivant = k < m.lecons.length - 1 ? `#formation/l/${id}/${k + 1}` : null;
    if (!leconLue(A, m, k)) sauverAcad({ l: { [`${id}_${k}`]: 1 } });
    if (suivant) location.hash = suivant; else demarrerQuiz(id);
  } else if (a === "f-quiz") demarrerQuiz(v);
  else if (a === "f-defi") demarrerDefi();
  else if (a === "f-rep" && F.s && F.s.rep == null) {
    F.s.rep = Number(v);
    const ok = F.s.qs[F.s.i].choix[F.s.rep].ok;
    if (ok) F.s.score++;
    haptique(ok ? "leger" : "fort");
    rendre();
  } else if (a === "f-suiv" && F.s) {
    if (F.s.i < F.s.qs.length - 1) { F.s.i++; F.s.rep = null; rendre(); }
    else finirSession(F.s);
    $("#contenu").scrollTop = 0;
  } else if (a === "f-x-rep" && F.x && F.x.rep == null) {
    const x = F.x; x.rep = Number(v); x.total++;
    const ok = x.q.choix[x.rep].ok;
    haptique(ok ? "leger" : "fort");
    if (ok) {
      x.score++; x.combo++;
      const gain = 5 + (x.combo % 5 === 0 ? 5 : 0);
      sauverAcad({ exXp: (A.exXp || 0) + gain, ex: { [x.type]: (A.ex?.[x.type] || 0) + 1 } });
      if (x.combo % 5 === 0) toast(`🔥 Combo ×${x.combo} · +5 XP bonus`, 1800);
    } else { x.combo = 0; rendre(); }
  } else if (a === "f-x-suiv" && F.x) {
    F.x.q = nouvelleQuestionExo(F.x.type); F.x.rep = null; rendre();
  } else if (a === "f-vf-go") lancerVraiFaux();
  else if (a === "f-vf" && F.vf?.etat === "jeu") {
    const vf = F.vf, [t, vrai, e] = vf.liste[vf.i % vf.liste.length], ok = (v === "1") === vrai;
    if (ok) vf.score++; else { vf.faux++; vf.erreurs.push([t, vrai, e]); }
    haptique(ok ? "leger" : "fort");
    vf.dernier = { ok, t, e: (vrai ? "C'était VRAI. " : "C'était FAUX. ") + e };
    vf.i++;
    if (vf.i >= vf.liste.length) { vf.liste = [...vf.liste, ...melange(VRAI_FAUX)]; }
    if (Date.now() >= vf.fin) finirVraiFaux(); else rendre();
  }
}
