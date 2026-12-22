# -*- coding: utf-8 -*-
"""Calendrier des événements (résultats, dividendes, banques centrales) pour le robot BipBourse.
Données publiques de Yahoo Finance (via la bibliothèque yfinance). Analyse seulement."""
import datetime as dt
from concurrent.futures import ThreadPoolExecutor

# Réunions des banques centrales (dates officielles publiées par la BCE et la Fed).
# Le jour indiqué est celui de la décision (BCE vers 14 h 15, Fed vers 20 h, heure de Paris).
BANQUES_CENTRALES = [
    *[(d, "bce") for d in ["2027-02-04", "2027-03-18", "2027-04-29", "2027-06-10",
                           "2027-07-22", "2027-09-09", "2027-10-28", "2027-12-16"]],
    *[(d, "fed") for d in ["2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09",
                           "2027-07-28", "2027-09-15", "2027-10-27", "2027-11-17"]],
]
NOMS_BC = {"bce": "BCE (zone euro)", "fed": "Fed (États-Unis)"}


def _date(x):
    if x is None:
        return None
    if isinstance(x, dt.datetime):
        return x.date()
    if isinstance(x, dt.date):
        return x
    try:
        return dt.date.fromisoformat(str(x)[:10])
    except ValueError:
        return None


def evenements_action(sym, nom, aujourdhui, jours=90):
    """Prochains résultats et dividendes d'une action (liste d'événements)."""
    import yfinance as yf
    debut = dt.date.fromisoformat(aujourdhui) - dt.timedelta(days=1)
    fin = debut + dt.timedelta(days=jours)
    out = []
    try:
        t = yf.Ticker(sym)
        cal = t.calendar or {}
    except Exception:
        return out
    if not isinstance(cal, dict):
        return out
    res = [d for d in (_date(x) for x in (cal.get("Earnings Date") or [])) if d]
    if res:
        d = min(res)
        if debut <= d <= fin:
            out.append({"date": d.isoformat(), "sym": sym, "nom": nom, "type": "resultats",
                        "estime": len(set(res)) > 1})
    ex = _date(cal.get("Ex-Dividend Date"))
    paie = _date(cal.get("Dividend Date"))
    montant = None
    if (ex and debut <= ex <= fin) or (paie and debut <= paie <= fin):
        try:
            info = t.info or {}
            montant = info.get("lastDividendValue") or None
            if info.get("dividendRate") and not montant:
                montant = info["dividendRate"]
        except Exception:
            montant = None
    if ex and debut <= ex <= fin:
        out.append({"date": ex.isoformat(), "sym": sym, "nom": nom, "type": "detachement",
                    "montant": round(float(montant), 4) if montant else None})
    if paie and debut <= paie <= fin and paie != ex:
        out.append({"date": paie.isoformat(), "sym": sym, "nom": nom, "type": "paiement",
                    "montant": round(float(montant), 4) if montant else None})
    return out


def lire_calendrier(liste, aujourdhui, jours=90):
    """liste : [(sym, nom, groupe)]. Renvoie les événements des 90 prochains jours, triés par date."""
    actions = [x for x in liste if not x[0].startswith("^")]
    with ThreadPoolExecutor(max_workers=4) as pool:
        lots = list(pool.map(lambda x: evenements_action(x[0], x[1], aujourdhui, jours), actions))
    ev = [e for lot in lots for e in lot]
    debut = dt.date.fromisoformat(aujourdhui)
    for d, bc in BANQUES_CENTRALES:
        if debut <= dt.date.fromisoformat(d) <= debut + dt.timedelta(days=jours):
            ev.append({"date": d, "sym": "", "nom": NOMS_BC[bc], "type": bc})
    ev.sort(key=lambda e: (e["date"], e["type"], e["nom"]))
    return ev


def phrase_evenement(e, devise="€"):
    """Une phrase simple pour le briefing et les bips."""
    t = e["type"]
    if t == "resultats":
        return f"{e['nom']} publie ses résultats" + (" (date estimée)" if e.get("estime") else "") + \
            " : l'action peut bouger fort."
    if t == "detachement":
        m = f" de {str(round(e['montant'], 2)).replace('.', ',')} {devise}" if e.get("montant") else ""
        return f"{e['nom']} détache son dividende{m} : le prix baisse d'autant à l'ouverture, c'est normal."
    if t == "paiement":
        return f"{e['nom']} verse son dividende aux actionnaires."
    if t == "bce":
        return "La BCE annonce ses taux d'intérêt (vers 14 h 15) : les marchés européens peuvent s'agiter."
    if t == "fed":
        return "La Fed américaine annonce ses taux (vers 20 h) : Wall Street peut s'agiter."
    return e["nom"]


# ------------------------------------------------------------------ actualités
import email.utils  # noqa: E402
import hashlib  # noqa: E402
import re  # noqa: E402
import unicodedata  # noqa: E402
import xml.etree.ElementTree as ET  # noqa: E402

import requests  # noqa: E402

GNEWS = "https://news.google.com/rss/search"
ENTETES = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"}
REQUETES_GENERALES = [
    "CAC 40 Bourse de Paris",
    "BCE OR Fed taux d'intérêt",
    "marchés financiers Wall Street",
    "pétrole OR inflation OR droits de douane économie",
]


def sans_accents(t):
    t = t.lower().replace("’", "'").replace("‘", "'")
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")


# thème : mots-clés (sans accents, minuscules). L'ordre compte : le premier thème trouvé gagne.
THEMES = [
    ("dividende", ["dividende", "rachat d'actions", "rachats d'actions", "rachete et annule", "propres actions"]),
    ("previsions", ["prevision", "objectif annuel", "objectifs annuels", "avertissement", "releve ses objectifs",
                    "abaisse ses objectifs", "guidance", "perspectives"]),
    ("recommandation", ["recommandation", "objectif de cours", "relevee a l'achat", "releve a l'achat",
                        "degrade", "rehausse", "a l'achat", "a la vente", "surperformance", "sous-performance"]),
    ("resultats", ["resultat", "benefice", "chiffre d'affaires", "ventes", "trimestre", "semestre", "perte nette",
                   "marge", "deprecie", "depreciation"]),
    ("acquisition", ["acquisition", "rachete", "rachat de", "fusion", "opa ", "offre publique", "cession",
                     "cede ", "s'empare"]),
    ("contrat", ["contrat", "commande", "remporte", "decroche"]),
    ("justice", ["amende", "enquete", "proces", "condamne", "plainte", "sanction", "perquisition"]),
    ("taux", ["bce", "fed ", "la fed", "taux d'interet", "taux directeur", "banque centrale", "lagarde", "powell"]),
    ("inflation", ["inflation", "prix a la consommation"]),
    ("petrole", ["petrole", "brent", "opep", "baril"]),
    ("douanes", ["droits de douane", "tarifs douaniers", "guerre commerciale", "taxe sur les importations"]),
    ("chine", ["chine", "chinois", "pekin"]),
    ("social", ["greve", "licenciement", "plan social", "suppression de postes", "suppressions de postes"]),
    ("tech", ["intelligence artificielle", " ia ", "puce", "semi-conducteur", "nvidia", "data center"]),
    ("geopolitique", ["guerre", "ukraine", "russie", "iran", "israel", "missile", "conflit", "otan"]),
    ("politique", ["gouvernement", "budget", "censure", "dissolution", "election", "premier ministre",
                   "assemblee nationale"]),
    ("notation", ["moody's", "fitch", "standard & poor", "note souveraine", "note de la france"]),
]
MOTS_POSITIFS = ["hausse", "bondit", "grimpe", "s'envole", "progresse", "depasse", "record", "meilleur", "superieur",
                 "releve", "rehausse", "remporte", "decroche", "accelere", "rebondit", "a l'achat", "baisse des taux",
                 "baisse ses taux", "surperformance", "solide", "optimiste", "envolee"]
MOTS_NEGATIFS = ["baisse", "recul", "chute", "plonge", "decoit", "decevant", "inferieur", "abaisse", "decoiv", "decu", "avertissement",
                 "degrade", "perte", "deficit", "ralentit", "s'effondre", "hausse des taux", "releve ses taux",
                 "a la vente", "sous-performance", "inquiet", "menace", "sanction", "amende", "greve"]


def theme_de(titre):
    t = " " + sans_accents(titre) + " "
    for nom, mots in THEMES:
        if any(m in t for m in mots):
            return nom
    return "autre"


def sens_de(titre, theme):
    t = " " + sans_accents(titre) + " "
    # cas où « baisse » est une bonne nouvelle
    if theme == "taux" and ("baisse des taux" in t or "baisse ses taux" in t or "abaisse ses taux" in t):
        return 1
    if theme == "inflation" and ("ralenti" in t or "recule" in t or "baisse" in t):
        return 1
    p = sum(1 for m in MOTS_POSITIFS if m in t)
    n = sum(1 for m in MOTS_NEGATIFS if m in t)
    if theme in ("justice", "social"):
        n += 1
    if theme == "contrat":
        p += 1
    return 1 if p > n else -1 if n > p else 0


def lire_rss(requete, jours=2, n=8):
    try:
        r = requests.get(GNEWS, params={"q": f"{requete} when:{jours}d", "hl": "fr", "gl": "FR", "ceid": "FR:fr"},
                         headers=ENTETES, timeout=20)
        r.raise_for_status()
        racine = ET.fromstring(r.content)
    except Exception:
        return []
    out = []
    for it in racine.iter("item"):
        titre = (it.findtext("title") or "").strip()
        source = (it.findtext("source") or "").strip()
        if source and titre.endswith(" - " + source):
            titre = titre[: -len(source) - 3].strip()
        try:
            quand = email.utils.parsedate_to_datetime(it.findtext("pubDate")).astimezone(dt.timezone.utc)
        except Exception:
            quand = None
        out.append({"titre": titre, "source": source, "lien": it.findtext("link") or "",
                    "ts": quand.isoformat() if quand else None})
        if len(out) >= n:
            break
    return out


def actions_citees(titre, noms):
    """noms : {sym: nom}. Renvoie les symboles dont le nom apparaît dans le titre."""
    t = sans_accents(titre)
    trouve = []
    for sym, nom in noms.items():
        n = sans_accents(nom)
        if len(n) < 3:
            continue
        if len(n) <= 4:
            # nom court (SES, Bic, Axa…) : on exige la majuscule, pour ne pas confondre avec « ses », « axa »…
            if re.search(r"(?<![\w])" + re.escape(nom) + r"(?![\w])", titre) or \
               re.search(r"(?<![\w])" + re.escape(nom.upper()) + r"(?![\w])", titre):
                trouve.append(sym)
        elif re.search(r"(?<![a-z0-9])" + re.escape(n) + r"(?![a-z0-9])", t):
            trouve.append(sym)
    return trouve


def lire_actus(suivies, univers):
    """suivies : [(sym, nom)] des actions des profils (favoris, positions) ; univers : {sym: nom}.
    Renvoie une liste d'actualités classées (les plus importantes d'abord)."""
    requetes = [(q, None) for q in REQUETES_GENERALES]
    requetes += [(f'"{nom}" bourse OR action', sym) for sym, nom in suivies[:20]]
    with ThreadPoolExecutor(max_workers=4) as pool:
        lots = list(pool.map(lambda x: (x[1], lire_rss(x[0])), requetes))
    vues, actus = set(), []
    maintenant = dt.datetime.now(dt.timezone.utc)
    for sym_req, lot in lots:
        for a in lot:
            cle = sans_accents(a["titre"])[:80]
            if not a["titre"] or cle in vues or re.search(r"\b(CALL|PUT|TURBO)\b|Cotation", a["titre"]):
                continue
            vues.add(cle)
            theme = theme_de(a["titre"])
            syms = actions_citees(a["titre"], univers)
            if sym_req and sym_req not in syms:
                # la recherche était sur cette action : on ne garde que si le nom est vraiment dans le titre
                continue
            age_h = (maintenant - dt.datetime.fromisoformat(a["ts"])).total_seconds() / 3600 if a["ts"] else 24
            score = (6 if any(s in dict(suivies) for s in syms) else 0) + (2 if theme != "autre" else 0) \
                + (1 if syms else 0) - age_h / 12
            actus.append({**a, "id": hashlib.md5(cle.encode()).hexdigest()[:10], "theme": theme,
                          "sens": sens_de(a["titre"], theme), "syms": syms[:5], "score": round(score, 2)})
    actus.sort(key=lambda a: -a["score"])
    # pas plus de 2 nouvelles sur le même sujet (même action, même thème) : évite les doublons d'une même info
    par_sujet, garde = {}, []
    for a in actus:
        sujet = (a["syms"][0] if a["syms"] else "", a["theme"])
        par_sujet[sujet] = par_sujet.get(sujet, 0) + 1
        if par_sujet[sujet] <= 2 or sujet == ("", "autre"):
            garde.append(a)
    return garde[:40]
