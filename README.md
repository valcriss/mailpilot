# MailPilot — Kit de développement v1.0.0
**Cadrage validé le 26 décembre 2026 · Licence cible MIT**

MailPilot est une passerelle MCP distante, auto-hébergée, mono-utilisateur et multi-comptes de messagerie. Elle permet à un assistant compatible de consulter et gérer des comptes IMAP/SMTP existants derrière OAuth, sans synchroniser durablement leur contenu.

## Démarrer le projet
1. Lire [AGENTS.md](AGENTS.md), puis [décisions](docs/01-decisions.md) et [cahier des charges](docs/02-fonctionnel.md).
2. Réaliser le **jalon 0 de compatibilité OAuth/MCP** du [backlog](planning/01-backlog.md), avant d'implémenter les fonctionnalités métier. Vérifier également l’accès aux packages du design system auprès du propriétaire du projet.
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
