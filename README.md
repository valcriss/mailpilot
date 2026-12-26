# MailPilot
**Cadrage validé le 26 décembre 2026 · Licence cible MIT**

MailPilot est une passerelle MCP distante, auto-hébergée, mono-utilisateur et multi-comptes de messagerie. Elle permet à un assistant compatible de consulter et gérer des comptes IMAP/SMTP existants derrière OAuth, sans synchroniser durablement leur contenu.

[Passation pour le prochain agent — avancement, limites et ordre de reprise](planning/05-passation.md)

## Limite connue et état du projet

Le 26 décembre 2026, le service a été retiré du serveur d’hébergement à la demande du propriétaire. SFR, le fournisseur visé en premier, refuse les connexions depuis l’adresse de ce serveur alors qu’il les accepte depuis une connexion résidentielle. Aucun relais n’est prévu. Voir [les protocoles](docs/07-protocoles.md). La compatibilité d’autres fournisseurs depuis un hébergeur n’est pas vérifiée.

## Développement du jalon 1

Le jalon 0 est validé. Le serveur Fastify fournit la santé, la découverte OAuth et l’outil protégé `ping`. Le [parcours OIDC du backoffice](docs/04-oauth.md#parcours-administrateur-mp-009) démarre sur `/auth/login`. `/admin` permet de gérer les comptes et de tester leur connexion. Aucun outil MCP ne lit encore les messages.

Le design system vient de GitHub Packages, qui exige une authentification même pour un paquet public : définir `NODE_AUTH_TOKEN` avec un jeton ayant le droit `read:packages` avant `npm ci`. Ne jamais l’écrire dans le dépôt.

Avec Node 24 (version dans `.nvmrc`), lancer depuis la racine :

```sh
npm ci --ignore-scripts
npm run check
```

Pour construire l’image de développement, compiler d’abord puis lancer `docker build -t mailpilot:dev .`. Les modèles de [deploy](deploy/) l’attendent dans `MAILPILOT_IMAGE`.

Les tests créent des clés temporaires et démarrent un serveur sur la boucle locale. Pour lancer le service, renseigner la [configuration](contracts/configuration.md) dans l’environnement, monter les secrets puis exécuter `npm start` après compilation. Le service écoute en HTTP interne derrière un proxy HTTPS.

Le démarrage nécessite désormais un volume SQLite privé et une clé externe. Voir le [guide du stockage et de la rotation des clés](docs/10-stockage.md).

## Documents du projet
1. Lire [AGENTS.md](AGENTS.md), puis [décisions](docs/01-decisions.md) et [cahier des charges](docs/02-fonctionnel.md).
2. Consulter les jalons et leurs dépendances dans le [backlog](planning/01-backlog.md).
3. Implémenter les contrats d'outils dans [contracts](contracts/), l'architecture et la sécurité dans [docs](docs/).
4. Utiliser les exemples [deploy](deploy/) comme cible de configuration, pas comme une application déjà disponible.
5. Exécuter le [plan de recette](planning/02-recette.md) et suivre la [stratégie de livraison](planning/03-livraison.md).

## Résultat attendu
- Une image GHCR multi-architectures, un conteneur applicatif, SQLite sur volume persistant.
- OAuth/OIDC externe, Authentik de référence, administration web intégrée.
- IMAP/SMTP TLS, lecture, recherche, brouillons, envoi, classement, suppression protégée, pièces jointes.
- Aucune API payante IA, aucun stockage permanent de mails, aucune dépendance Redis, PostgreSQL, Sentry ou Prometheus.
- Usage cible ChatGPT et Claude avec transport Streamable HTTP.

## Jalon 0

Le prototype de recette expose uniquement un outil MCP `ping`. Aucune fonction de messagerie n’est activée.

Depuis `spikes/j0`, avec Node 24 et OpenSSL, exécuter `npm ci --ignore-scripts` puis `npm test`. La CI utilise des clés éphémères et des données synthétiques. Pour inclure Inspector 2.21.0 installé dans le PATH, définir `TEST_INSPECTOR=1`.

Pour tester un déploiement, définir `MCP_RESOURCE` (URL HTTPS terminée par /mcp) et `OAUTH_ISSUER` (URL HTTPS terminée par /), puis lancer `node smoke.mjs`. Les valeurs réelles et le rapport de recette restent hors Git.
