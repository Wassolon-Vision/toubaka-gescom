# TOUBAKA GESCOM

Application de gestion de commerce : ventes, crédits, stock, caisse, Mobile Money, dépenses et bilan, en francs guinéens. Elle s'installe sur le téléphone et fonctionne sans internet ; les données partent en ligne dès que la connexion revient.

- `public/` : l'application (HTML, CSS, JavaScript)
- `src/` : le serveur Cloudflare Workers (`regles.js` décide des droits patron / vendeur)
- `migrations/` : la structure de la base Cloudflare D1

## Commandes

- `npm install` puis `npm test` : vérifie le serveur
- `npm run dev` : lance l'application sur l'ordinateur. Créez d'abord `.dev.vars` avec `CODE_INSTALLATION=un-code`, puis lancez `npx wrangler d1 migrations apply DB --local`

## Mise en ligne

Cloudflare publie chaque changement envoyé sur la branche `main` (commande de déploiement : `npx wrangler deploy`).
Un nouveau fichier dans `migrations/` doit être appliqué avant avec `npx wrangler d1 migrations apply DB --remote`.
Le secret `CODE_INSTALLATION` sert une seule fois, à créer le compte du patron. Ne l'écrivez jamais dans ce dépôt.
