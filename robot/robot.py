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
  6. le matin, envoie le brief de 9 h.

Les clés ne sont jamais dans ce fichier : elles viennent des « secrets » de GitHub
(FIREBASE_CLE, et TELEGRAM_TOKEN / TELEGRAM_CHAT_ID si tu les as ajoutés).

Usage :
  python robot/robot.py            (respecte les horaires de bourse)
  python robot/robot.py --force    (tourne tout de suite, quelle que soit l'heure)
  python robot/robot.py --brief    (envoie le brief maintenant, pour tester)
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

PARIS = ZoneInfo("Europe/Paris")
APP_URL = "https://soumagnasevan-tech.github.io/bipbourse/"
YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/{}"
ENTETES = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"}

SEUIL_MOUVEMENT = 5.0   # % dans la journée
SEUIL_CHUTE = 10.0      # au-delà : « vérifie l'actualité avant d'acheter »
STOP_LOSS = 0.08
STOP_SUIVEUR = 0.15
REGLAGES_DEFAUT = {"capital": 20.0, "mise": 10.0, "frais": "fixe"}
NOTIF_DEFAUT = {"achat": True, "mouvement": True, "brief": True}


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


def envoyer_push(db, titre, texte, lien="#alertes", sorte="achat", prefs=None, profil=None):
    """Notification sur les appareils où on a touché « Activer les notifications ».
    prefs : {profil: préférences}. Chaque appareil suit les préférences de son propriétaire.
    profil : n'envoyer qu'aux appareils de ce profil (ex. brief personnel)."""
    from firebase_admin import messaging
    prefs = prefs or {}
    def veut(d):
        pr = (d.to_dict() or {}).get("profil", "moi")
        if profil is not None and pr != profil:
            return False
        return prefs.get(pr, NOTIF_DEFAUT).get(sorte, True)
    docs = [d for d in db.collection("appareils").stream() if veut(d)]
    if not docs:
        return 0
    msgs = [messaging.Message(
        token=doc.get("token"),
        data={"titre": titre, "texte": texte, "lien": lien},
        webpush=messaging.WebpushConfig(
            headers={"Urgency": "high", "TTL": "21600"},
            notification=messaging.WebpushNotification(
                title=titre, body=texte, icon=APP_URL + "icones/icone-192.png",
                tag=f"{sorte}-{hashlib.md5((titre + texte).encode()).hexdigest()[:8]}"),
            fcm_options=messaging.WebpushFCMOptions(link=APP_URL + lien)))
        for doc in docs if doc.get("token")]
    if not msgs:
        return 0
    rep = messaging.send_each(msgs)
    for doc, r in zip(docs, rep.responses):
        if not r.success and isinstance(r.exception, (messaging.UnregisteredError,
                                                        messaging.SenderIdMismatchError)):
            doc.reference.delete()  # appareil qui n'existe plus
        elif not r.success:
            print(f"   (notification non envoyée : {r.exception})")
    return rep.success_count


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


# ------------------------------------------------------------------ principal
def main():
    force = "--force" in sys.argv
    test_brief = "--brief" in sys.argv
    now = maintenant()
    h = now.hour + now.minute / 60
    semaine = now.weekday() < 5
    seance = semaine and 8.9 <= h <= 17.9
    soir_usa = semaine and 21.5 <= h <= 23.0
    if not (force or test_brief or seance or soir_usa):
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

    # Liste à analyser : univers + favoris
    liste = list(UNIVERS)
    connus = {s for s, _, _ in liste}
    for f in [f for p in profils.values() for f in (p.get("favoris") or [])]:
        if f.get("s") and f["s"] not in connus:
            liste.append((f["s"], f.get("n") or f["s"], "Favoris"))
            connus.add(f["s"])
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
        envoyer_push(db, titre, texte, f"#fiche/{al['sym']}", "achat", prefs)
        envoyer_telegram(f"{titre}\n{texte}")
    if len(achats) > 6:
        envoyer_push(db, f"🟢 {len(achats) - 6} autres achats possibles", "Ouvre BipBourse pour les voir.",
                     "#alertes", "achat", prefs)
    if mouvements:
        noms = ", ".join(f"{m['nom']} {fmt_pct(m['var'])}" for m in mouvements[:4])
        plus = f" et {len(mouvements) - 4} autres" if len(mouvements) > 4 else ""
        titre = f"🟡 {len(mouvements)} gros mouvement{'s' if len(mouvements) > 1 else ''}"
        envoyer_push(db, titre, noms + plus, "#alertes", "mouvement", prefs)
        envoyer_telegram(f"{titre}\n{noms}{plus}")

    # 4. Le robot joue aussi
    robot = portefeuille_robot(db, reglages, analyses, achats, aujourdhui)

    # 5. Marché du jour
    marche = None
    if not soir_usa or force:
        marche = marche_du_jour(analyses, aujourdhui)
        marche["maj"] = firestore.SERVER_TIMESTAMP
        db.collection("marche").document("jour").set(marche)

    # 6. Brief du matin (une fois par jour de bourse, au premier passage après 9 h)
    etat_ref = db.collection("etat").document("robot")
    etat = etat_ref.get()
    etat = etat.to_dict() if etat.exists else {}
    if test_brief or (seance and h >= 9.0 and etat.get("brief_date") != aujourdhui):
        prix_de = lambda s: (analyses.get(s) or {}).get("prix")
        v_rob = valeur_portefeuille(robot, prix_de)
        hier = (now - dt.timedelta(days=4)).date().isoformat()
        recentes = [d.to_dict() for d in db.collection("alertes").where("date", ">=", hier).stream()]
        nb_achat = sum(1 for r in recentes if r.get("type") == "achat")
        bouts = []
        if marche and marche.get("cac"):
            bouts.append(f"CAC 40 {fmt_nb(marche['cac']['prix'], 0)} pts ({fmt_pct(marche['cac']['var'])})")
        bouts.append(f"{nb_achat} alerte{'s' if nb_achat > 1 else ''} d'achat ces derniers jours")
        texte = " · ".join(bouts)
        for pid in (profils or {"moi": {}}):
            tr = db.collection("entrainement").document(pid).get()
            v_p = valeur_portefeuille(tr.to_dict() if tr.exists else None, prix_de)
            perso = texte + (f" · toi {fmt_nb(v_p)} € · robot {fmt_nb(v_rob)} €"
                             if v_p is not None and v_rob is not None else "")
            envoyer_push(db, "☀️ Brief du matin", perso, "#marche", "brief", prefs, profil=pid)
            if pid == "moi":
                envoyer_telegram(f"☀️ Brief du matin\n{perso}")
        etat["brief_date"] = aujourdhui
        etat["brief"] = texte
        print("Brief envoyé : " + texte)

    etat.update(derniere=firestore.SERVER_TIMESTAMP, lisibles=len(ok), total=len(res),
                nouvelles=len(nouvelles))
    etat_ref.set(etat)
    print("Terminé.")


if __name__ == "__main__":
    main()
