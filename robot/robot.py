# -*- coding: utf-8 -*-
"""
Robot BipBourse, version en ligne (il tourne sur GitHub, pas sur ton Mac).

Robot d'ANALYSE seulement : il n'achète RIEN avec de l'argent réel.
À chaque passage, il :
  1. lit les prix publics sur Yahoo Finance (SBF 120, petites tech, USA, tes favoris) ;
  2. cherche les signaux de ta stratégie (prix sous la bande basse Bollinger 20 j x2)
     et les gros mouvements du jour (plus de 5 %) ;
  3. range tout dans Firebase, pour l'appli sur ton iPhone et ton PC ;
  4. t'envoie une notification (iPhone, et Telegram si tu l'as réglé) ;
  5. fait jouer son portefeuille fictif (« le robot joue aussi ») ;
  6. le matin, avant l'ouverture, prépare le briefing de 30 secondes.

Les clés ne sont jamais dans ce fichier : elles viennent des « secrets » de GitHub
(FIREBASE_CLE, et TELEGRAM_TOKEN / TELEGRAM_CHAT_ID si tu les as ajoutés).

Usage :
  python robot/robot.py            (respecte les horaires de bourse)
  python robot/robot.py --force    (tourne tout de suite, quelle que soit l'heure)
  python robot/robot.py --brief    (envoie le briefing maintenant, pour tester)
  python robot/robot.py --essai    (lit tout, n'écrit rien, n'envoie rien : pour vérifier)
"""
import datetime as dt
import hashlib
import json
import math
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from zoneinfo import ZoneInfo

import requests

sys.path.insert(0, os.path.dirname(__file__))
from univers import UNIVERS  # noqa: E402
import infos  # noqa: E402

PARIS = ZoneInfo("Europe/Paris")
APP_URL = "https://soumagnasevan-tech.github.io/bipbourse/"
YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/{}"
ENTETES = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"}

SEUIL_MOUVEMENT = 5.0   # % dans la journée
SEUIL_CHUTE = 10.0      # au-delà : « vérifie l'actualité avant d'acheter »
STOP_LOSS = 0.08
STOP_SUIVEUR = 0.15
REGLAGES_DEFAUT = {"capital": 20.0, "mise": 10.0, "frais": "fixe"}
NOTIF_DEFAUT = {"achat": True, "mouvement": True, "brief": True, "favori": True, "calendrier": True, "actu": True}
SEUIL_FAVORI = 3.0      # % : alerte par défaut sur une action suivie (réglable action par action)


# ------------------------------------------------------------------ outils
def maintenant():
    return dt.datetime.now(PARIS)


def frais_ordre(montant, mode):
    """Frais de courtage d'un ordre, comme dans l'appli Mac."""
    if mode == "aucun":
        return 0.0
    if mode == "pct":
        return max(montant * 0.005, 1.99)
    return 1.0  # « fixe » : 1 € par ordre (réglage par défaut)


def devise(sym):
    return "$" if "." not in sym and not sym.startswith("^") else "€"


def arrondi(x, n=4):
    return None if x is None else round(float(x), n)


def fmt_nb(x, dec=2):
    return f"{x:,.{dec}f}".replace(",", " ").replace(".", ",")


def fmt_pct(x):
    return f"{x:+.1f} %".replace(".", ",")


# ------------------------------------------------------------------ prix
def lire_yahoo(sym, plage="1y", intervalle="1d", essais=3):
    for i in range(essais):
        try:
            r = requests.get(YAHOO.format(sym), params={"range": plage, "interval": intervalle},
                             headers=ENTETES, timeout=20)
            if r.status_code == 429:
                time.sleep(3 * (i + 1))
                continue
            r.raise_for_status()
            res = r.json()["chart"]["result"][0]
            ts = res.get("timestamp") or []
            cl = res["indicators"]["quote"][0]["close"]
            points = [(t, c) for t, c in zip(ts, cl) if c is not None]
            return points, res.get("meta", {})
        except Exception:
            time.sleep(1.5 * (i + 1))
    return None, None


def indicateurs(closes):
    out = {}
    if len(closes) >= 20:
        w = closes[-20:]
        m = sum(w) / 20
        sd = math.sqrt(sum((x - m) ** 2 for x in w) / 20)
        out.update(sma20=m, bas=m - 2 * sd, haut=m + 2 * sd)
    if len(closes) >= 200:
        out["mm200"] = sum(closes[-200:]) / 200
    if len(closes) >= 15:
        gains = pertes = 0.0
        for a, b in zip(closes[-15:-1], closes[-14:]):
            d = b - a
            gains += max(d, 0)
            pertes += max(-d, 0)
        out["rsi"] = 100.0 if pertes == 0 else 100 - 100 / (1 + gains / pertes)
    return out


def analyser(sym, nom, groupe):
    points, meta = lire_yahoo(sym)
    if not points or len(points) < 2:
        return {"sym": sym, "nom": nom, "groupe": groupe, "erreur": True}
    dates = [dt.datetime.fromtimestamp(t, PARIS).date().isoformat() for t, _ in points]
    closes = [c for _, c in points]
    prix, veille = closes[-1], closes[-2]
    d = {"sym": sym, "nom": nom, "groupe": groupe, "devise": devise(sym),
         "prix": prix, "var": (prix - veille) / veille * 100, "date": dates[-1],
         "dates": dates[-260:], "closes": [arrondi(c) for c in closes[-260:]], "erreur": False}
    d.update(indicateurs(closes))
    return d


# ------------------------------------------------------------------ Firebase
def ouvrir_firebase():
    import firebase_admin
    from firebase_admin import credentials, firestore
    cle = os.environ.get("FIREBASE_CLE", "").strip()
    if not cle:
        sys.exit("Le secret FIREBASE_CLE manque dans GitHub (Settings > Secrets > Actions).")
    firebase_admin.initialize_app(credentials.Certificate(json.loads(cle)))
    return firestore.client()


def envoyer_push(db, titre, texte, lien="#alertes", sorte="achat", prefs=None, profil=None, profils=None):
    """Notification sur les appareils où on a touché « Activer les notifications ».
    prefs : {profil: préférences}. Chaque appareil suit les préférences de son propriétaire.
    profil : n'envoyer qu'aux appareils de ce profil (ex. briefing personnel).
    Chaque bip est aussi rangé dans « bips » : l'appli en garde l'historique (la cloche 🔔)."""
    from firebase_admin import firestore, messaging
    prefs = prefs or {}
    def veut(pr):
        if profil is not None and pr != profil:
            return False
        return prefs.get(pr, NOTIF_DEFAUT).get(sorte, True)
    # qui doit recevoir ce bip (même s'il n'a pas encore d'appareil enregistré)
    cibles = [profil] if profil is not None else (profils or list(prefs) or ["moi"])
    cibles = [p for p in cibles if veut(p)]
    if not cibles:
        return 0
    db.collection("bips").add({"ts": firestore.SERVER_TIMESTAMP, "titre": titre, "texte": texte, "lien": lien,
                               "sorte": sorte, "profils": cibles})
    docs = [d for d in db.collection("appareils").stream() if veut((d.to_dict() or {}).get("profil", "moi"))]
    msgs, cibles_docs = [], []
    for doc in docs:
        if not doc.get("token"):
            continue
        cibles_docs.append(doc)
        msgs.append(messaging.Message(
            token=doc.get("token"),
            data={"titre": titre, "texte": texte, "lien": lien, "sorte": sorte},
            webpush=messaging.WebpushConfig(
                headers={"Urgency": "high", "TTL": "21600"},
                notification=messaging.WebpushNotification(
                    title=titre, body=texte, icon=APP_URL + "icones/icone-192.png",
                    tag=f"{sorte}-{hashlib.md5((titre + texte).encode()).hexdigest()[:8]}"),
                fcm_options=messaging.WebpushFCMOptions(link=APP_URL + lien))))
    if not msgs:
        print(f"   🔕 « {titre} » : aucun appareil enregistré pour {', '.join(cibles)}")
        return 0
    rep = messaging.send_each(msgs)
    for doc, r in zip(cibles_docs, rep.responses):
        if not r.success and isinstance(r.exception, (messaging.UnregisteredError,
                                                        messaging.SenderIdMismatchError)):
            doc.reference.delete()  # appareil qui n'existe plus
        elif not r.success:
            print(f"   (notification non envoyée : {r.exception})")
    print(f"   🔔 « {titre} » → {rep.success_count}/{len(msgs)} appareil(s)")
    return rep.success_count


def alertes_favoris(db, profils, prefs, analyses, etat, aujourdhui):
    """Bip personnel quand une action suivie dépasse son seuil (par défaut ±3 %).
    Un nouveau bip part à chaque palier franchi : 3 %, puis 6 %, puis 9 %…"""
    deja = etat.get("favoris_bips") or {}
    if deja.get("date") != aujourdhui:
        deja = {"date": aujourdhui, "vus": {}}
    for pid, p in profils.items():
        a_dire = []
        for f in p.get("favoris") or []:
            seuil = f.get("seuil", SEUIL_FAVORI)
            a = analyses.get(f.get("s"))
            if not seuil or not a or a.get("erreur") or a["date"] != aujourdhui:
                continue
            palier = int(abs(a["var"]) // seuil)
            cle = f"{pid}|{a['sym']}|{'h' if a['var'] > 0 else 'b'}".replace(".", "_")
            if palier >= 1 and palier > deja["vus"].get(cle, 0):
                deja["vus"][cle] = palier
                a_dire.append((f, a, seuil))
        for f, a, seuil in a_dire[:4]:
            nom = f.get("n") or a["nom"]
            sens = "monte" if a["var"] > 0 else "baisse"
            titre = f"⭐ {nom} {fmt_pct(a['var'])} aujourd'hui"
            texte = (f"Ton action suivie {sens} fort : {fmt_nb(a['prix'])} {a['devise']}. "
                     f"Ton seuil d'alerte est de ±{fmt_nb(seuil, 0)} %.")
            envoyer_push(db, titre, texte, f"#fiche/{a['sym']}", "favori", prefs, profil=pid)
        if len(a_dire) > 4:
            noms = ", ".join(f"{(f.get('n') or a['nom'])} {fmt_pct(a['var'])}" for f, a, _ in a_dire[4:8])
            envoyer_push(db, f"⭐ {len(a_dire) - 4} autres actions suivies bougent fort", noms, "#suivies",
                         "favori", prefs, profil=pid)
    etat["favoris_bips"] = deja


def compter_appareils(db):
    n = {}
    for d in db.collection("appareils").stream():
        p = (d.to_dict() or {}).get("profil", "moi")
        n[p] = n.get(p, 0) + 1
    return n


def envoyer_telegram(texte):
    token = os.environ.get("TELEGRAM_TOKEN", "").strip()
    chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat:
        return False
    try:
        r = requests.post(f"https://api.telegram.org/bot{token}/sendMessage",
                          json={"chat_id": chat, "text": texte}, timeout=20)
        return r.ok
    except Exception:
        return False


# ------------------------------------------------------------------ le robot joue aussi
def portefeuille_robot(db, reglages, analyses, nouvelles_achats, aujourdhui):
    ref = db.collection("entrainement").document("robot")
    snap = ref.get()
    p = snap.to_dict() if snap.exists else None
    if not p:
        p = {"capital": reglages["capital"], "mise": reglages["mise"], "frais": reglages["frais"],
             "cash": reglages["capital"], "positions": [], "historique": [],
             "depart": aujourdhui}
    change = False
    # 1. ventes
    restantes = []
    for pos in p["positions"]:
        a = analyses.get(pos["sym"])
        if not a or a.get("erreur") or a["date"] != aujourdhui:
            restantes.append(pos)
            continue
        prix = a["prix"]
        pos["plus_haut"] = max(pos.get("plus_haut", pos["prix_achat"]), prix)
        raison = None
        if a.get("sma20") and prix >= a["sma20"]:
            raison = "Retour à la moyenne 20 jours"
        elif prix <= pos["prix_achat"] * (1 - STOP_LOSS):
            raison = "Stop-loss −8 %"
        elif prix <= pos["plus_haut"] * (1 - STOP_SUIVEUR):
            raison = "Stop suiveur −15 %"
        if raison:
            brut = pos["qte"] * prix
            fv = frais_ordre(brut, p["frais"])
            net = brut - fv
            p["cash"] += net
            cout = pos["qte"] * pos["prix_achat"] + pos.get("frais_achat", 0)
            p["historique"].append({**pos, "prix_vente": prix, "date_vente": aujourdhui,
                                    "frais_vente": fv, "raison": raison, "gain": net - cout})
            change = True
            print(f"   🤖 vend {pos['nom']} à {prix:.2f} ({raison})")
        else:
            restantes.append(pos)
            change = True  # plus_haut mis à jour
    p["positions"] = restantes
    # 2. achats sur les nouvelles alertes d'achat
    tenues = {x["sym"] for x in p["positions"]}
    for al in nouvelles_achats:
        if al["sym"] in tenues or al.get("attention"):
            continue
        mise = min(p["mise"], p["cash"] - frais_ordre(p["mise"], p["frais"]))
        if mise < 1:
            break
        fa = frais_ordre(mise, p["frais"])
        p["cash"] -= mise + fa
        p["positions"].append({"id": f"{aujourdhui}-{al['sym']}", "sym": al["sym"], "nom": al["nom"],
                               "qte": mise / al["prix"], "prix_achat": al["prix"],
                               "date": aujourdhui, "plus_haut": al["prix"], "frais_achat": fa,
                               "pourquoi": "Alerte d'achat Bollinger (automatique)"})
        tenues.add(al["sym"])
        change = True
        print(f"   🤖 achète {al['nom']} pour {mise:.2f}")
    if change or not snap.exists:
        p["historique"] = p["historique"][-300:]
        ref.set(p)
    return p


def valeur_portefeuille(p, prix_de):
    if not p:
        return None
    v = p.get("cash", 0)
    for pos in p.get("positions", []):
        v += pos["qte"] * (prix_de(pos["sym"]) or pos["prix_achat"])
    return v


# ------------------------------------------------------------------ marché du jour
def marche_du_jour(analyses, aujourdhui):
    cac_pts, meta = lire_yahoo("^FCHI", plage="1d", intervalle="5m")
    cac_j, _ = lire_yahoo("^FCHI", plage="5d", intervalle="1d")
    cac = None
    if cac_j and len(cac_j) >= 2:
        prix = (meta or {}).get("regularMarketPrice") or cac_j[-1][1]
        veille = cac_j[-2][1] if dt.datetime.fromtimestamp(cac_j[-1][0], PARIS).date().isoformat() == aujourdhui else cac_j[-1][1]
        if (meta or {}).get("chartPreviousClose"):
            veille = meta["chartPreviousClose"]
        cac = {"prix": prix, "var": (prix - veille) / veille * 100, "veille": veille,
               "points": [[t, arrondi(c, 2)] for t, c in (cac_pts or [])]}
    fr = [a for a in analyses.values()
          if not a.get("erreur") and a["groupe"] != "USA" and a["date"] == aujourdhui]
    fr.sort(key=lambda a: a["var"])
    court = lambda a: {"sym": a["sym"], "nom": a["nom"], "prix": arrondi(a["prix"], 3),
                       "var": arrondi(a["var"], 2)}
    return {"date": aujourdhui, "cac": cac,
            "hausses": [court(a) for a in reversed(fr[-5:])],
            "baisses": [court(a) for a in fr[:5]],
            "nb_hausse": sum(1 for a in fr if a["var"] > 0),
            "nb_baisse": sum(1 for a in fr if a["var"] < 0)}


# ------------------------------------------------------------------ briefing du matin
MONDE = [
    ("^GSPC", "S&P 500", "🇺🇸", "New York"),
    ("^IXIC", "Nasdaq", "🇺🇸", "tech US"),
    ("^N225", "Nikkei", "🇯🇵", "Tokyo"),
    ("^FCHI", "CAC 40", "🇫🇷", "Paris"),
    ("EURUSD=X", "Euro / dollar", "💶", "change"),
    ("BZ=F", "Pétrole", "🛢️", "Brent"),
    ("GC=F", "Or", "🥇", "valeur refuge"),
]
JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]


def quand(date_iso, aujourdhui):
    """« hier », « vendredi », « aujourd'hui »… pour une date de séance."""
    if not date_iso:
        return "à la dernière séance"
    d, a = dt.date.fromisoformat(date_iso), dt.date.fromisoformat(aujourdhui)
    if d == a:
        return "aujourd'hui"
    if (a - d).days == 1:
        return "hier"
    if (a - d).days < 7:
        return JOURS[d.weekday()]
    return f"le {d.day}/{d.month}"


def lire_monde():
    def un(x):
        sym, nom, ico, info = x
        pts, meta = lire_yahoo(sym, plage="5d", intervalle="1d")
        if not pts or len(pts) < 2:
            return None
        prix = (meta or {}).get("regularMarketPrice") or pts[-1][1]
        veille = pts[-2][1]
        date = dt.datetime.fromtimestamp(pts[-1][0], PARIS).date().isoformat()
        return {"s": sym, "nom": nom, "ico": ico, "info": info, "prix": arrondi(prix, 4),
                "var": arrondi((prix - veille) / veille * 100, 2), "date": date}
    with ThreadPoolExecutor(max_workers=4) as pool:
        return [m for m in pool.map(un, MONDE) if m]


def evol(v, passe=False):
    """« monte (+0,6 %) », « a fini en baisse (−0,4 %) », « est stable »…"""
    if v is None or abs(v) < 0.15:
        return "a fini stable" if passe else "est stable"
    mot = ("a fini en hausse" if v > 0 else "a fini en baisse") if passe else ("monte" if v > 0 else "recule")
    return f"{mot} ({fmt_pct(v)})"


def faire_briefing(db, profil, donnees, monde, alertes_recentes, aujourdhui):
    """Briefing de 30 secondes pour un profil : marchés, robot, actions suivies.
    Renvoie le document à ranger dans briefing/{profil}."""
    m = {x["s"]: x for x in monde}
    points = []
    # 1. cette nuit dans le monde
    us, jp = m.get("^GSPC"), m.get("^N225")
    bouts = []
    if us:
        bouts.append(f"Wall Street {evol(us['var'], True)} {quand(us['date'], aujourdhui)} soir")
    if jp:
        bouts.append(f"Tokyo {evol(jp['var'], True)} ce matin" if jp["date"] == aujourdhui
                     else f"Tokyo {evol(jp['var'], True)} {quand(jp['date'], aujourdhui)}")
    if bouts:
        points.append({"ico": "🌍", "texte": " et ".join(bouts) + "."})
    moy = [x["var"] for x in (us, jp, m.get("^IXIC")) if x and x.get("var") is not None]
    humeur = sum(moy) / len(moy) if moy else 0
    meteo = "☀️" if humeur >= 0.4 else "🌤️" if humeur >= 0 else "⛅" if humeur >= -0.6 else "🌧️"
    meteo_txt = ("Ambiance plutôt positive avant l'ouverture" if humeur >= 0.4
                 else "Ambiance calme avant l'ouverture" if humeur >= -0.6
                 else "Ambiance tendue avant l'ouverture")
    # 2. Paris
    cac = m.get("^FCHI")
    if cac:
        if cac["date"] == aujourdhui:
            points.append({"ico": "🇫🇷", "texte": f"Le CAC 40 {evol(cac['var'])} ce matin, à {fmt_nb(cac['prix'], 0)} points."})
        else:
            points.append({"ico": "🇫🇷", "texte": f"Le CAC 40 a fini {quand(cac['date'], aujourdhui)} à "
                           f"{fmt_nb(cac['prix'], 0)} points ({fmt_pct(cac['var'])})."})
    # 3. le robot
    if alertes_recentes:
        der = max(a["date"] for a in alertes_recentes)
        achats = [a for a in alertes_recentes if a["date"] == der and a.get("type") == "achat"]
        if achats:
            noms = ", ".join(a["nom"] for a in achats[:3]) + (" …" if len(achats) > 3 else "")
            points.append({"ico": "🤖", "texte": f"Le robot a repéré {len(achats)} achat{'s' if len(achats) > 1 else ''} "
                           f"possible{'s' if len(achats) > 1 else ''} {quand(der, aujourdhui)} : {noms}."})
        else:
            points.append({"ico": "🤖", "texte": f"Pas de signal d'achat {quand(der, aujourdhui)} : le robot attend une vraie occasion."})
    # 4. tes actions suivies
    fav = donnees.get("favoris", [])
    if fav:
        top = max(fav, key=lambda f: abs(f["var"]))
        if abs(top["var"]) >= 1:
            points.append({"ico": "⭐", "texte": f"Dans tes actions suivies, {top['n']} a le plus bougé "
                           f"{quand(top.get('date'), aujourdhui)} ({fmt_pct(top['var'])})."})
        else:
            points.append({"ico": "⭐", "texte": "Tes actions suivies ont peu bougé : rien d'inquiétant."})
    # 5. pétrole, dollar
    pe, eu = m.get("BZ=F"), m.get("EURUSD=X")
    if pe and abs(pe["var"]) >= 1.5:
        points.append({"ico": "🛢️", "texte": f"Le pétrole {evol(pe['var'])} : "
                       + ("bon pour TotalEnergies, moins pour les compagnies aériennes." if pe["var"] > 0
                          else "moins bon pour TotalEnergies, plutôt bon pour les compagnies aériennes.")})
    if eu and abs(eu["var"]) >= 0.6:
        points.append({"ico": "💶", "texte": f"L'euro {evol(eu['var'])} face au dollar : "
                       + ("les entreprises qui vendent beaucoup aux États-Unis y perdent un peu." if eu["var"] > 0
                          else "bon pour les entreprises qui vendent beaucoup aux États-Unis.")})
    for x in donnees.get("en_plus", []):
        points.append(x)
    return {"date": aujourdhui, "heure": maintenant().strftime("%H:%M"), "meteo": meteo, "meteo_txt": meteo_txt,
            "monde": monde, "points": points[:7], "alertes": [
                {"sym": a["sym"], "nom": a["nom"], "type": a.get("type"), "var": a.get("var"),
                 "attention": a.get("attention", False), "date": a["date"]}
                for a in sorted(alertes_recentes, key=lambda a: a["date"], reverse=True)[:6]],
            "favoris": sorted(fav, key=lambda f: -abs(f["var"]))[:6],
            "agenda": donnees.get("agenda", []), "actus": donnees.get("actus", [])}


ICO_EVT = {"resultats": "📊", "detachement": "💶", "paiement": "💰", "bce": "🏦", "fed": "🏦"}


def calendrier_du_jour(db, liste, etat, aujourdhui, essai=False):
    """Résultats, dividendes et banques centrales des 90 prochains jours.
    Lu sur Yahoo une fois par jour (le matin), puis gardé dans Firebase (calendrier/prochains)."""
    ref = db.collection("calendrier").document("prochains")
    if not essai and etat.get("calendrier_date") == aujourdhui:
        s = ref.get()
        return (s.to_dict() or {}).get("evenements", []) if s.exists else []
    debut = time.time()
    ev = infos.lire_calendrier(liste, aujourdhui)
    print(f"Calendrier : {len(ev)} événements lus en {time.time() - debut:.0f} s.")
    if essai:
        for e in ev[:25]:
            print("   ", e["date"], ICO_EVT.get(e["type"], ""), e["type"], e["nom"], e.get("montant") or "")
        return ev
    from firebase_admin import firestore
    ref.set({"date": aujourdhui, "maj": firestore.SERVER_TIMESTAMP, "evenements": ev})
    etat["calendrier_date"] = aujourdhui
    return ev


def mes_actions(db, p, pid):
    """Symboles qui concernent un profil : ses actions suivies et ses positions d'entraînement."""
    mes = {f.get("s"): f.get("n") or f.get("s") for f in (p.get("favoris") or []) if f.get("s")}
    tr = db.collection("entrainement").document(pid).get()
    for x in ((tr.to_dict() or {}).get("positions") or []) if tr.exists else []:
        mes.setdefault(x.get("sym"), x.get("nom") or x.get("sym"))
    return mes


def actus_du_moment(db, profils, liste, etat, prefs, essai=False, forcer=False):
    """Actualités (Google Actualités, en français), classées par thème. Relu au plus toutes les 90 minutes.
    Bip si une nouvelle importante touche une action d'un profil."""
    from firebase_admin import firestore
    ref = db.collection("actus").document("jour")
    dernier = etat.get("actus_ts")
    if not (essai or forcer) and dernier and time.time() - dernier < 90 * 60:
        s = ref.get()
        return (s.to_dict() or {}).get("liste", []) if s.exists else []
    mes_par_profil = {pid: mes_actions(db, p, pid) for pid, p in (profils or {"moi": {}}).items()}
    suivies = {}
    for mes in mes_par_profil.values():
        suivies.update(mes)
    univers = {s: n for s, n, _ in liste}
    univers.update(suivies)
    debut = time.time()
    actus = infos.lire_actus(list(suivies.items()), univers)
    print(f"Actualités : {len(actus)} lues en {time.time() - debut:.0f} s.")
    if essai:
        for a in actus[:20]:
            print(f"   [{a['theme']:>13} {a['sens']:+d}] {a['titre'][:90]} ({a['source']}) {a['syms']}")
        return actus
    ref.set({"maj": firestore.SERVER_TIMESTAMP, "liste": actus})
    etat["actus_ts"] = time.time()
    vus = set(etat.get("actus_vus") or [])
    premiere_fois = not vus
    for pid, mes in mes_par_profil.items():
        nouvelles = [a for a in actus if a["id"] not in vus and a["theme"] != "autre"
                     and any(s in mes for s in a["syms"])]
        if premiere_fois:
            break  # au tout premier passage on ne bipe pas tout l'historique
        for a in nouvelles[:2]:
            noms = ", ".join(mes[s] for s in a["syms"] if s in mes)
            envoyer_push(db, f"📰 {noms} : une nouvelle à comprendre", a["titre"], f"#actu/{a['id']}", "actu",
                         prefs, profil=pid)
    etat["actus_vus"] = ([a["id"] for a in actus] + list(vus))[:300]
    return actus


def actus_profil(actus, mes, n=3):
    """Les nouvelles à mettre dans le briefing d'un profil : d'abord ses actions, puis l'économie."""
    a_lui, deja = [], set()
    for a in actus:  # une seule nouvelle par action
        s = next((s for s in a["syms"] if s in mes), None)
        if s and s not in deja:
            a_lui.append(a)
            deja.add(s)
    eco = [a for a in actus if a["theme"] in ("taux", "inflation", "petrole", "douanes", "geopolitique", "politique",
                                               "chine", "tech", "notation") and a not in a_lui]
    return [{"id": a["id"], "titre": a["titre"], "source": a["source"]} for a in (a_lui[:2] + eco)[:n]]


def agenda_profil(db, p, pid, cal, aujourdhui):
    """Les événements d'aujourd'hui et de demain qui concernent ce profil (ses actions + banques centrales)."""
    mes = {f.get("s") for f in (p.get("favoris") or [])}
    tr = db.collection("entrainement").document(pid).get()
    mes |= {x.get("sym") for x in ((tr.to_dict() or {}).get("positions") or [])} if tr.exists else set()
    d = dt.date.fromisoformat(aujourdhui)
    demain = (d + dt.timedelta(days=3 if d.weekday() == 4 else 1)).isoformat()
    garde = lambda e: e["sym"] in mes or e["type"] in ("bce", "fed")
    du_jour = [e for e in cal if e["date"] == aujourdhui and garde(e)]
    suivant = [e for e in cal if e["date"] == demain and garde(e)]
    court = lambda e: {"sym": e["sym"], "nom": e["nom"], "type": e["type"], "ico": ICO_EVT.get(e["type"], "📅"),
                       "texte": infos.phrase_evenement(e, devise(e["sym"]) if e["sym"] else "€")}
    return [court(e) for e in du_jour], [court(e) for e in suivant], demain


def briefings(db, profils, prefs, aujourdhui, cal=None, actus=None, essai=False):
    """Prépare et envoie le briefing du matin de chaque profil."""
    from firebase_admin import firestore
    monde = lire_monde()
    depuis = (dt.date.fromisoformat(aujourdhui) - dt.timedelta(days=5)).isoformat()
    alertes = [d.to_dict() for d in db.collection("alertes").where("date", ">=", depuis).stream()]
    alertes = [a for a in alertes if a.get("date") and a["date"] < aujourdhui]
    resultat = {}
    for pid, p in (profils or {"moi": {}}).items():
        fav = []
        for f in (p.get("favoris") or [])[:40]:
            c = db.collection("cours").document(f["s"].replace("/", "_")).get()
            c = c.to_dict() if c.exists else {}
            if c.get("prix") is not None and c.get("var") is not None:
                fav.append({"s": f["s"], "n": f.get("n") or f["s"], "prix": c["prix"], "var": round(c["var"], 2),
                            "date": c.get("date")})
        auj, dem, jour_dem = agenda_profil(db, p, pid, cal or [], aujourdhui)
        en_plus = []
        if auj:
            en_plus.append({"ico": "📅", "texte": "Aujourd'hui : " + " ".join(e["texte"] for e in auj[:2])})
        if dem:
            qd = "Demain" if (dt.date.fromisoformat(jour_dem) - dt.date.fromisoformat(aujourdhui)).days == 1 else "Lundi"
            en_plus.append({"ico": "🗓️", "texte": f"{qd} : " + ", ".join(
                f"{e['nom']} ({'résultats' if e['type'] == 'resultats' else 'dividende' if e['type'] in ('detachement', 'paiement') else 'taux'})"
                for e in dem[:3]) + "."})
        b = faire_briefing(db, pid, {"favoris": fav, "agenda": auj, "en_plus": en_plus,
                                     "actus": actus_profil(actus or [], mes_actions(db, p, pid))},
                           monde, alertes, aujourdhui)
        resultat[pid] = b
        if essai:
            print(json.dumps(b, ensure_ascii=False, indent=1))
            continue
        b["maj"] = firestore.SERVER_TIMESTAMP
        db.collection("briefing").document(pid).set(b)
        texte = " ".join(x["texte"] for x in b["points"][:2])
        envoyer_push(db, f"{b['meteo']} Ton briefing du matin", texte, "#briefing", "brief", prefs, profil=pid)
        perso = [e for e in auj if e["sym"]]
        if perso:
            envoyer_push(db, "📅 Aujourd'hui : " + ", ".join(
                f"{'résultats' if e['type'] == 'resultats' else 'dividende'} de {e['nom']}" for e in perso[:3]),
                perso[0]["texte"], "#calendrier", "calendrier", prefs, profil=pid)
        if pid == "moi":
            envoyer_telegram(f"{b['meteo']} Briefing du matin\n" + "\n".join("• " + x["texte"] for x in b["points"]))
    return resultat


# ------------------------------------------------------------------ principal
def main():
    force = "--force" in sys.argv
    test_brief = "--brief" in sys.argv
    essai = "--essai" in sys.argv   # lit tout, n'écrit rien, n'envoie rien : affiche ce qu'il ferait
    now = maintenant()
    h = now.hour + now.minute / 60
    semaine = now.weekday() < 5
    seance = semaine and 8.9 <= h <= 17.9
    soir_usa = semaine and 21.5 <= h <= 23.0
    avant_ouverture = semaine and 7.75 <= h < 8.9
    if not (force or test_brief or essai or seance or soir_usa or avant_ouverture):
        print(f"{now:%A %H:%M} à Paris : bourse fermée, le robot se repose.")
        return

    print("Robot d'ANALYSE — il n'achète rien avec de l'argent réel.")
    db = ouvrir_firebase()
    from firebase_admin import firestore

    # Profils (chaque personne autorisée a son document : « moi », « papa »…)
    profils = {d.id: (d.to_dict() or {}) for d in db.collection("utilisateur").stream()}
    moi = profils.get("moi", {})
    reglages = {**REGLAGES_DEFAUT, **{k: moi[k] for k in REGLAGES_DEFAUT if k in moi}}
    prefs = {pid: {**NOTIF_DEFAUT, **(p.get("notif") or {})} for pid, p in profils.items()}
    aujourdhui = now.date().isoformat()
    etat_ref = db.collection("etat").document("robot")
    etat = etat_ref.get()
    etat = etat.to_dict() if etat.exists else {}

    # Liste à analyser : univers + favoris
    liste = list(UNIVERS)
    connus = {s for s, _, _ in liste}
    for f in [f for p in profils.values() for f in (p.get("favoris") or [])]:
        if f.get("s") and f["s"] not in connus:
            liste.append((f["s"], f.get("n") or f["s"], "Favoris"))
            connus.add(f["s"])

    if essai:
        print("MODE ESSAI : rien n'est écrit ni envoyé.")
        cal = calendrier_du_jour(db, liste, etat, aujourdhui, essai=True)
        actus = actus_du_moment(db, profils, liste, etat, prefs, essai=True)
        briefings(db, profils, prefs, aujourdhui, cal, actus, essai=True)
        return
    # Avant 9 h : seulement le briefing du matin (une fois par jour)
    if avant_ouverture and not (force or test_brief):
        if etat.get("briefing_date") != aujourdhui:
            cal = calendrier_du_jour(db, liste, etat, aujourdhui)
            actus = actus_du_moment(db, profils, liste, etat, prefs, forcer=True)
            briefings(db, profils, prefs, aujourdhui, cal, actus)
            etat_ref.set({"briefing_date": aujourdhui, "briefing_ts": firestore.SERVER_TIMESTAMP,
                          **{k: etat.get(k) for k in ("calendrier_date", "actus_ts", "actus_vus")}}, merge=True)
            print("Briefing du matin envoyé.")
        else:
            print("Briefing déjà envoyé ce matin.")
        return

    liste_complete = list(liste)
    if soir_usa and not force:
        liste = [x for x in liste if x[2] in ("USA", "Favoris")]
    print(f"Analyse de {len(liste)} actions…")
    with ThreadPoolExecutor(max_workers=6) as pool:
        res = list(pool.map(lambda x: analyser(*x), liste))
    analyses = {a["sym"]: a for a in res}
    ok = [a for a in res if not a.get("erreur")]
    print(f"{len(ok)}/{len(res)} actions lisibles.")

    # 1. Cours → Firebase
    batch, n = db.batch(), 0
    for a in res:
        ref = db.collection("cours").document(a["sym"].replace("/", "_"))
        if a.get("erreur"):
            batch.set(ref, {"sym": a["sym"], "nom": a["nom"], "groupe": a["groupe"],
                            "erreur": True, "maj": firestore.SERVER_TIMESTAMP}, merge=True)
        else:
            doc = {k: (arrondi(v) if isinstance(v, float) else v) for k, v in a.items()}
            doc["maj"] = firestore.SERVER_TIMESTAMP
            batch.set(ref, doc)
        n += 1
        if n % 400 == 0:
            batch.commit()
            batch = db.batch()
    batch.commit()
    if not soir_usa or force:
        db.collection("meta").document("univers").set(
            {"liste": [{"s": s, "n": nm, "g": g} for s, nm, g in liste]})

    # 2. Alertes
    nouvelles = []
    for a in ok:
        if a["date"] != aujourdhui and not force:
            continue  # pas de séance aujourd'hui pour cette action
        prix, var = a["prix"], a["var"]
        if a.get("bas") and prix < a["bas"]:
            sorte = "achat"
        elif abs(var) >= SEUIL_MOUVEMENT:
            sorte = "mouvement"
        else:
            continue
        aid = f"{a['date']}_{a['sym']}_{sorte}".replace("/", "_")
        ref = db.collection("alertes").document(aid)
        if ref.get().exists:
            continue  # déjà prévenu aujourd'hui
        attention = var <= -SEUIL_CHUTE
        al = {"id": aid, "date": a["date"], "sym": a["sym"], "nom": a["nom"], "groupe": a["groupe"],
              "type": sorte, "prix": arrondi(prix), "var": arrondi(var, 2), "devise": a["devise"],
              "sma": arrondi(a.get("sma20")), "bas": arrondi(a.get("bas")),
              "stop": arrondi(prix * (1 - STOP_LOSS)), "mise": reglages["mise"],
              "qte": arrondi(reglages["mise"] / prix, 5), "attention": attention,
              "rsi": arrondi(a.get("rsi"), 1), "mini": a["closes"][-40:],
              "ts": firestore.SERVER_TIMESTAMP}
        ref.set(al)
        nouvelles.append(al)
    achats = [x for x in nouvelles if x["type"] == "achat"]
    mouvements = [x for x in nouvelles if x["type"] == "mouvement"]
    print(f"Nouvelles alertes : {len(achats)} achat(s), {len(mouvements)} gros mouvement(s).")

    # 3. Notifications
    for al in achats[:6]:
        d = al["devise"]
        titre = f"🟢 Achat possible : {al['nom']}"
        texte = (f"{fmt_nb(al['prix'])} {d} ({fmt_pct(al['var'])}). Vendre vers {fmt_nb(al['sma'])} {d}, "
                 f"stop {fmt_nb(al['stop'])} {d}.")
        if al["attention"]:
            titre = f"⚠️ Grosse chute : {al['nom']}"
            texte = f"{fmt_pct(al['var'])} aujourd'hui. Vérifie l'actualité avant tout achat."
        envoyer_push(db, titre, texte, f"#fiche/{al['sym']}", "achat", prefs, profils=list(profils) or ["moi"])
        envoyer_telegram(f"{titre}\n{texte}")
    if len(achats) > 6:
        envoyer_push(db, f"🟢 {len(achats) - 6} autres achats possibles", "Ouvre BipBourse pour les voir.",
                     "#alertes", "achat", prefs, profils=list(profils) or ["moi"])
    if mouvements:
        noms = ", ".join(f"{m['nom']} {fmt_pct(m['var'])}" for m in mouvements[:4])
        plus = f" et {len(mouvements) - 4} autres" if len(mouvements) > 4 else ""
        titre = f"🟡 {len(mouvements)} gros mouvement{'s' if len(mouvements) > 1 else ''}"
        envoyer_push(db, titre, noms + plus, "#alertes", "mouvement", prefs, profils=list(profils) or ["moi"])
        envoyer_telegram(f"{titre}\n{noms}{plus}")

    # 3 bis. Tes actions suivies : alerte quand elles bougent plus que ton seuil
    alertes_favoris(db, profils, prefs, analyses, etat, aujourdhui)

    # 3 ter. L'actualité (toutes les 90 minutes environ)
    if not soir_usa or force:
        try:
            actus_du_moment(db, profils, liste_complete, etat, prefs)
        except Exception as e:
            print(f"   (actualités indisponibles : {e})")

    # 4. Le robot joue aussi
    portefeuille_robot(db, reglages, analyses, achats, aujourdhui)

    # 5. Marché du jour
    marche = None
    if not soir_usa or force:
        marche = marche_du_jour(analyses, aujourdhui)
        marche["maj"] = firestore.SERVER_TIMESTAMP
        db.collection("marche").document("jour").set(marche)

    # 6. Briefing du matin (s'il n'est pas parti avant 9 h, par exemple si GitHub était en retard)
    if test_brief or (seance and etat.get("briefing_date") != aujourdhui):
        briefings(db, profils, prefs, aujourdhui, calendrier_du_jour(db, liste, etat, aujourdhui),
                  actus_du_moment(db, profils, liste, etat, prefs))
        etat["briefing_date"] = aujourdhui
        etat["briefing_ts"] = firestore.SERVER_TIMESTAMP
        print("Briefing du matin envoyé.")

    etat["appareils"] = compter_appareils(db)
    etat.update(derniere=firestore.SERVER_TIMESTAMP, lisibles=len(ok), total=len(res),
                nouvelles=len(nouvelles))
    etat_ref.set(etat)
    print("Terminé.")


if __name__ == "__main__":
    main()
