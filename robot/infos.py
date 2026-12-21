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
