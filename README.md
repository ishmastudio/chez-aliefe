# CHEZ ALIEFÊ — Application de commande de repas

Application React progressive (PWA) pour la gestion des commandes de repas du restaurant **Chez Aliefê**.

## Fonctionnalités

- 🍽️ **Menu du jour** — Menu configurable par jour de la semaine
- 🏢 **Services partenaires** — Code service, lieux de livraison, heure de livraison, validation matricule
- 📍 **Localisation GPS** — Capture de position ou saisie manuelle sauvegardée
- 💵 **Multi-tarifs** — Paiement cash ou pris en charge par le service
- 🎨 **Apparence** — Couleur principale, bannière, message configurable depuis l'admin
- 📦 **Admin** — Gestion des commandes, services, menus, horaires
- 🛒 **Caisse POS** — Vente sur place multi-moyens de paiement
- 📄 **Factures PDF** — Facturation mensuelle par service
- ⏰ **Auto-livraison** — Commandes marquées "Livré" automatiquement 1 min après l'heure configurée

## Stack technique

- **Frontend** : React 18 + Tailwind CSS
- **Backend** : Firebase Firestore (base de données temps réel)
- **Stockage** : Firebase Storage (images)
- **Auth** : SHA-256 hashing (Web Crypto API)

## Installation

```bash
npm install
```

Créez un fichier `.env` à la racine :

```env
REACT_APP_FIREBASE_API_KEY=...
REACT_APP_FIREBASE_AUTH_DOMAIN=...
REACT_APP_FIREBASE_PROJECT_ID=...
REACT_APP_FIREBASE_STORAGE_BUCKET=...
REACT_APP_FIREBASE_MESSAGING_SENDER_ID=...
REACT_APP_FIREBASE_APP_ID=...
```

## Lancement

```bash
npm start
```

## Build production

```bash
npm run build
```

## Collections Firestore requises

- `passwords/main` → `{ admin: "<sha256>", caisse: "<sha256>" }`
- `config/main` → `{ menu_lib: [], day_assign: {}, horaires: {}, apparence: {} }`
- `orders` → auto-créée
- `services` → auto-créée
