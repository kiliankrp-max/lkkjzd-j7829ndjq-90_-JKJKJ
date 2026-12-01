# Huntd Landing

Vitrine statique. Zero dependance, pur HTML/CSS/JS.

## Fichiers

- `index.html` - page unique
- `logo-vinted.webp`, `logo-huntd.png` - assets

## Config

Dans index.html, `APP_BASE` pointe vers le backend Huntd (auth + Stripe).

Dev local: `http://localhost:3000` (par defaut).

Prod: inject via window.APP_BASE avant le script, ex:
```html
<script>window.APP_BASE = 'https://app.huntd.com';</script>
```

## Deploy

- Vercel: drag drop le dossier, zero config.
- Netlify: `netlify deploy --dir=. --prod`
- Cloudflare Pages: push git.
- Serveur statique: nginx/caddy sert `index.html`.

## CORS

Le backend Huntd doit autoriser `Access-Control-Allow-Origin: https://huntd.com` (ou wildcard dev) + `Access-Control-Allow-Credentials: true` pour que les appels `/api/auth/me` et `/api/billing/*` fonctionnent avec `credentials: 'include'`.

A ajouter dans server.js du backend (actuellement non-CORS).

## Local preview

```sh
python -m http.server 8080
```
ou
```sh
npx serve .
```
