# Huntd V1.0.0 - Deploiement multi-tenant

## Nouveautes

- Comptes utilisateurs (email/mot de passe, scrypt + session cookie signee HMAC).
- Donnees isolees par utilisateur (`data/users/<uid>/db.json`, `config.json`, `photos/`, `backups/`).
- Essai gratuit (`TRIAL_DAYS=7` par defaut).
- Abonnement Stripe en mode subscription + Customer Portal.
- Paywall client une fois l'essai termine.
- Scraping Vinted anonyme (`_vintedSession`) partage inchange. Compte acheteur Vinted stocke par utilisateur en memoire (reconnexion requise apres restart).

## Installation

```sh
npm install
cp .env.example .env
# Edite .env avec tes cles Stripe et PUBLIC_URL
node server.js
```

Le premier compte cree devient automatiquement `admin` (acces total, sans abonnement).

## Stripe

1. Dashboard Stripe > Produits > creer un produit recurrent (mensuel). Copie le `price_id` dans `STRIPE_PRICE_ID`.
2. Cle API secrete (`sk_live_...`) dans `STRIPE_SECRET_KEY`.
3. Webhook endpoint = `PUBLIC_URL/api/billing/webhook`, evenements:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoke.payment_failed`
4. Copie le webhook signing secret dans `STRIPE_WEBHOOK_SECRET`.

## Hebergement

Node >=18. Tout serveur VPS (DigitalOcean, Hetzner, Fly.io, Render). Reverse proxy TLS devant (Caddy/Nginx). `PUBLIC_URL` en `https://` -> cookies secure automatiques.

Variables critiques:
- `HOST=0.0.0.0` pour ecouter en public.
- `DATA_DIR` sur un volume persistant.
- `APP_SECRET` fixe (sinon regenere a chaque demarrage -> toutes les sessions invalidees).

## Risque Vinted

Le scraping (`svc-catalogue` et OAuth password) viole les CGU Vinted (anti-automation). Risques:
- Blocage IP du serveur.
- Fermeture des comptes buyer connectes des revendeurs.
- Mise en demeure pour usage commercial.

Choix avant commercialisation:
- Garder tel quel -> continue a fonctionner tant que Vinted ne bloque pas.
- Deplacer le scraping cote client (extension/PWA) -> chaque revendeur scrape depuis sa propre IP.
- Supprimer les actions ecrites (bump, offer, message, accept-offer) et garder seulement la lecture publique.

## Sessions in-memory

Les sessions auth sont en memoire. Un redemarrage deconnecte tout le monde. Remplacer par Redis / fichier si usage reel.

## Backups

Chaque PUT `/api/state` declenche une copie horodatee (max 1 par 10 min, 30 gardes). Par utilisateur. Backup externe du dossier `data/` recommande.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
