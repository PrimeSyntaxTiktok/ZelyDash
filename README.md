# ZelyDash

Tableau de bord, overlays en jeu et copilote vocal pour **Euro Truck Simulator 2** et **American Truck Simulator**.

## Installer

1. Télécharge **`ZelyDash-Setup-x.y.z.exe`** dans les [Releases](https://github.com/PrimeSyntaxTiktok/ZelyDash/releases/latest).
2. Lance-le et suis l'installation (aucun droit administrateur nécessaire). Windows peut afficher « Windows a protégé votre ordinateur » : clique sur **Informations complémentaires** puis **Exécuter quand même** (l'installateur n'est pas signé).
3. Au premier lancement, un assistant t'accompagne : installation du plugin du jeu en un clic, unités, overlays, voix.

Tout est inclus dans l'installateur : le lecteur de télémétrie, le plugin du jeu, la voix et le moteur de synthèse vocale. Rien d'autre à installer.

### Mises à jour

ZelyDash vérifie les nouvelles versions au démarrage puis toutes les 6 heures. Quand une version est disponible, il la propose ; un clic la télécharge, l'installe et relance ZelyDash. Tes réglages et ton historique (`%APPDATA%\ZelyDash`) sont conservés, et le raccourci du Bureau est mis à jour.

## Ce que ça fait

- **Tableau de bord** : 32 widgets activables et réordonnables (vitesse, compte-tours, rapport, carburant, AdBlue, moteur, voyants, mission, navigation, repos, remorques, forces G, graphiques, consommation, finances, tracé GPS, roues…).
- **Overlays par-dessus le jeu** : profils (Conduite, Minimal, Livraison et les tiens), placement libre jusqu'en bas de l'écran, taille, fond et **transparence** par widget ou pour tous à la fois.
  - `Ctrl+Maj+E` : placer les overlays (glisser, molette pour la taille, clic droit pour les options, Échap pour terminer)
  - `Ctrl+Maj+H` : afficher ou masquer
  - `Ctrl+Maj+P` : profil suivant
  - `Ctrl+Maj+D` : afficher ou masquer ZelyDash
  - Règle le jeu en **plein écran fenêtré** (ou fenêtré) : en plein écran exclusif, Windows ne peut rien afficher par-dessus.
- **Copilote vocal** : voix neuronale française hors ligne (Piper), chaque alerte lue une seule fois. Les alertes sont intelligentes : par exemple « allumez vos phares » seulement s'il fait nuit, que tu roules et que tes feux sont éteints, jamais juste après que tu as touché aux phares. Vitesse, carburant, AdBlue, repos, délai de livraison, frein de parc, voyants, dégâts. Autres voix téléchargeables en un clic.
- **Historique** automatique (livraisons, amendes, péages, ferries, trains, pleins), export Excel, sauvegarde et restauration.
- **Statistiques** : revenus, dépenses, revenu par km, XP, top cargaisons et destinations.
- **Tablette / téléphone** : le tableau de bord s'ouvre dans un navigateur du réseau local (Paramètres → Avancé).
- **OBS** : `http://127.0.0.1:31377/overlay.html` comme source navigateur (fond transparent).
- **Mode démo** pour tout découvrir sans lancer le jeu.

## Architecture

```
Jeu ──plugin scs-telemetry.dll──▶ mémoire partagée Local\SCSTelemetry
      bin/telemetry-bridge.exe (C#/.NET 8, autonome) lit la mémoire et écrit du JSON
      src/main (Electron) : événements, alertes, voix, mises à jour, serveur HTTP + WebSocket :31377
      src/web : tableau de bord, overlay transparent, accès navigateur (mêmes widgets)
```

| Fichier | Rôle |
|---|---|
| `bridge/Program.cs` | lecture de la mémoire partagée du plugin (révision 12) |
| `src/main/telemetry.js` | événements, moteur d'alertes (délais, hystérésis, anti-répétition), session |
| `src/main/tts.js` | synthèse vocale Piper, cache des phrases |
| `src/main/plugins.js` | détection des jeux Steam, installation du plugin |
| `src/main/updater.js` | mises à jour depuis les releases GitHub |
| `src/web/js/widgets.js` | bibliothèque de widgets |

## Développement

```
Installer.bat          # npm install + binaire Electron + compilation du bridge
npm start              # lancer
npm run demo           # mode démo
npm run build:bridge   # recompiler bin/telemetry-bridge.exe (.NET 8 SDK)
npm run dist           # construire l'installateur dans dist/
npm run release        # construire et publier une release GitHub (GH_TOKEN requis)
```

Fichiers lourds non versionnés, à placer avant `npm run dist` : `bin/telemetry-bridge.exe` (compilé par `build:bridge`), `resources/piper/` (Piper 2023.11.14-2 Windows x64) et `resources/voices/fr_FR-siwis-medium.onnx(.json)`.

## Crédits et licences

- Plugin de télémétrie : [scs-sdk-plugin](https://github.com/RenCloud/scs-sdk-plugin) (RenCloud, truckermudgeon), licence MIT, voir `resources/plugin/LICENSE-scs-sdk-plugin.txt`.
- Synthèse vocale : [Piper](https://github.com/rhasspy/piper) (licence MIT) et voix [piper-voices](https://huggingface.co/rhasspy/piper-voices) (Siwis : jeu de données SIWIS, CC BY 4.0).
- Euro Truck Simulator 2 et American Truck Simulator sont des marques de SCS Software. ZelyDash est un projet indépendant.
