# BipBourse — version iPhone et PC

L'appli web de ton robot d'analyse boursière. **Analyse seulement : aucun achat réel, aucun courtier.**

- **Appli** : https://soumagnasevan-tech.github.io/bipbourse/
- Accès réservé au compte Google autorisé (vérifié par l'appli *et* par les règles de Firebase).
- Sur iPhone : ouvre le lien dans Safari → Partager → « Sur l'écran d'accueil ». Ouvre l'appli depuis son icône, puis Réglages → « Activer les notifications » (iOS 16.4 ou plus récent).

## Ce qu'il y a dans ce dépôt

| Fichier | Rôle |
|---|---|
| `index.html`, `style.css`, `app.js` | L'appli (s'adapte au PC et à l'iPhone, zoom bloqué) |
| `firebase-messaging-sw.js` | Reçoit les notifications quand l'appli est fermée |
| `manifest.webmanifest`, `icones/` | Icône et nom sur l'écran d'accueil |
| `robot/robot.py` | Le robot : prix Yahoo, alertes Bollinger, gros mouvements, marché du jour, robot qui joue, brief de 9 h |
| `robot/univers.py` | Les 133 actions surveillées (SBF 120, petites tech, USA) |
| `.github/workflows/robot.yml` | Fait tourner le robot toutes les 30 min pendant la séance |
| `firestore.rules` | Règles de sécurité à coller dans Firebase |

## Secrets GitHub (jamais dans le code)

Settings → Secrets and variables → Actions :
- `FIREBASE_CLE` : la clé privée du compte de service Firebase (obligatoire).
- `TELEGRAM_TOKEN` et `TELEGRAM_CHAT_ID` : facultatifs, pour recevoir aussi les alertes sur Telegram.

## Lancer le robot à la main

Onglet **Actions** → « Robot BipBourse » → **Run workflow** (mode `force`, ou `brief` pour tester le brief).
