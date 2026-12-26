# MailPilot — Passation au prochain agent

**État au 26 décembre 2026 · Branche `develop` · Dernier commit applicatif [fa53741](https://github.com/valcriss/mailpilot/commit/fa537418e02b9925fd7187d2223e702bb1b9e017)**

**J0 est validé par le propriétaire. J1 est en cours.** La prochaine tâche recommandée est de terminer MP-010 sur le serveur Fastify, puis de traiter MP-011 avant toute connexion à un serveur de messagerie. Aucun accès à une boîte réelle n’est nécessaire pour ces travaux.

| Où regarder | État au moment de la passation |
|---|---|
| [Branche develop](https://github.com/valcriss/mailpilot/tree/develop) | Code applicatif J1 sous `src/`. Le dernier push inclut MP-009. La branche locale était synchronisée avec GitHub avant rédaction de cette note. |
| [CI J1 du commit fa53741](https://github.com/valcriss/mailpilot/actions/runs/51989821891) | Succès sur runner auto-hébergé Linux x64. Le contrôle local a passé 21 tests, dont 8 sur l’administration. |
| Serveur de recette | Le dernier déploiement connu exécute le prototype [spikes/j0](../spikes/j0/). Seul `ping` est exposé comme outil MCP. Les routes web J1 n’y ont pas été déployées. |
| Backoffice | Authentification implémentée. L’écran des comptes reste à créer. Après connexion, `/admin` redirige pour l’instant vers `/api/admin/me`. |
| Messagerie | Le stockage des paramètres et des secrets est disponible. Les connexions IMAP/SMTP, l’API de gestion des comptes et les outils de messagerie restent à réaliser. |

## 1. Reprendre le travail

Lire [AGENTS.md](../AGENTS.md) et les [décisions validées](../docs/01-decisions.md). Utiliser le [backlog](01-backlog.md) pour les dépendances, la [matrice de recette](02-recette.md) pour les preuves attendues et les [contrats MCP](../contracts/README.md) pour les outils. Les seuils marqués « proposés » dans les décisions restent à arbitrer.

Depuis la racine, vérifier l’état du dépôt avant toute modification. Préserver les changements locaux. Si la branche courante diffère, vérifier le contexte avant de revenir sur `develop`.

```sh
git status -sb
git log -4 --oneline
node --version
npm ci --ignore-scripts
npm run check
```

Utiliser Node **24.24.0** selon [.nvmrc](../.nvmrc). Les tests utilisent des répertoires temporaires, des clés éphémères et la boucle locale. Ils n’exigent aucun secret du serveur. `npm run check` lance Biome, la compilation TypeScript stricte et les tests Node. `npm start` exige la [configuration d’exécution](../contracts/configuration.md), une base privée et l’accès aux découvertes OIDC.

Le propriétaire valide chaque jalon. Il a demandé de travailler sur `develop` et d’utiliser les runners GitHub Actions **self-hosted**. Le [workflow J1](../.github/workflows/j1.yml) cible les modifications du code, des tests, de la configuration de compilation et des dépendances sur `develop` ou `main`. Une modification documentaire seule ne le déclenche pas. Après un push autorisé, vérifier que le SHA du run correspond au commit attendu et attendre sa conclusion. Ne pas exécuter de code de PR non fiable sur un runner ayant accès aux ressources internes.

## 2. Travaux livrés et limites

| Tickets | Réalisé et vérifié | À garder en tête |
|---|---|---|
| MP-001 à 003 | Ping HTTPS réel via ChatGPT Plus, Claude et MCP Inspector. Renouvellement constaté pour ChatGPT et Claude. Inspector a réussi après activation des contrôles de ressource et PKCE. | Ces résultats concernent J0. La redirection locale et la session temporaire d’Inspector ont été retirées. La rotation JWKS a été simulée. |
| MP-005 | Les trois packages du design system Backoffice ont été installés localement en version commune 0.3.3. Les 25 composants, leurs contrats et les variables CSS ont été contrôlés. | À la vérification, la version source 0.9.0 n’était pas publiée. Les dépendances UI ne sont pas intégrées dans l’application. Vérifier les droits GitHub Packages du runner avant MP-013. |
| MP-004 et 006 | Node 24, TypeScript strict, Fastify, SDK MCP, tests et configuration validée au démarrage. [Configuration](../src/config/runtime.ts) et [démarrage](../src/main.ts). | Les exceptions réseau privées sont refusées en attendant MP-011. Le niveau de journalisation est validé, le service de logs reste à intégrer. |
| MP-007 | [Stockage](../src/storage/) SQLite local, WAL, verrou exclusif, clés étrangères, migrations transactionnelles avec sommes de contrôle, comptes et secrets. Les mises à jour contrôlent la génération. | Le schéma couvre les besoins actuels. Audit, quotas, envois et intentions de mutation nécessiteront de nouvelles migrations. Les opérations du dépôt de données ne sont pas encore des routes HTTP. |
| MP-008 | AES-256-GCM lié au compte et au champ, contrôle au démarrage, génération de clé, sauvegarde, rotation et restauration. Tests d’altération, de mauvaise clé, d’interruption simulée et de rollback. | Seuls les mots de passe sont chiffrés. Protéger la base et ses copies. Conserver les clés hors du volume. Suivre le [guide de reprise](../docs/10-stockage.md). |
| MP-009 | [Client OIDC](../src/auth/oidc.ts) et [sessions](../src/auth/admin.ts). Code avec PKCE S256, state et nonce, validation de signature, propriétaire, cookies sécurisés, CSRF, contrôle Origin et déconnexion. | Découverte réelle vérifiée. Le flux complet a été testé avec un IdP simulé. La recette interactive avec MFA et déconnexion Authentik reste à faire après déploiement J1. |

### Repères pour modifier le code

- [src/app.ts](../src/app.ts) assemble les routes, sépare MCP et administration et expose `/health`. [src/auth/access.ts](../src/auth/access.ts) valide les jetons MCP. Le prototype J0 est une référence de recette. Développer les fonctionnalités dans `src/`.
- L’identité repose sur le couple issuer et subject. Les deux applications Authentik ont des émetteurs distincts. Vérifier le sujet de chacune. Les en-têtes d’identité, le nom de connexion et l’adresse mail ne font pas autorité.
- Pour le backoffice, commencer sur `/auth/login`. Lire `/api/admin/csrf` après connexion, puis transmettre `X-CSRF-Token` et l’origine exacte sur les écritures. Les sessions expirent après 30 minutes d’inactivité ou 8 heures au total par défaut. Voir le [parcours MP-009](../docs/04-oauth.md#parcours-administrateur-mp-009).
- Les suites [runtime](../tests/runtime.test.ts), [admin](../tests/admin.test.ts) et [stockage](../tests/storage.test.ts) couvrent des parties des scénarios de recette. Un identifiant Txx dans un test unitaire ne clôt pas à lui seul un scénario manuel ou de bout en bout.

## 3. Terminer J1 dans cet ordre

1. **MP-010 — protection du serveur MCP.** Partir de la découverte RFC 9728, du challenge 401 et du contrôle JWT déjà présents. Comparer les erreurs 401/403 et la redécouverte aux exigences de [docs/04-oauth.md](../docs/04-oauth.md). Compléter T01–T04 sur le code J1, notamment expiration, changement de clé, indisponibilité JWKS, scope insuffisant et rejet des ID tokens. Vérifier la distinction des jetons si les mappings Authentik changent. Documenter la fenêtre de validité résiduelle en cas de révocation hors ligne. Tester en environnement isolé le traitement de la ressource à l’échange de code.
2. **MP-011 — connexions sortantes.** Centraliser la validation des hôtes, ports, réponses DNS et adresses IPv4/IPv6. Épingler l’adresse validée au socket et conserver le nom pour TLS. Tester T11–T12, dont DNS rebinding, certificats invalides, refus de STARTTLS et exceptions privées strictement ciblées. Suivre [les règles de sécurité](../docs/05-securite.md).
3. **MP-012 — API des comptes.** Raccorder le dépôt SQLite au [contrat HTTP](../docs/06-donnees-api-ui.md). Ajouter les DTO expurgés, presets, tests IMAP et SMTP sans envoi et gestion des erreurs. Couvrir T09–T12 avec des services isolés. Le serveur doit accepter un test de configuration sans enregistrer le compte.
4. **MP-013 — interface.** Intégrer le design system validé, respecter son guide et les contrats de composants. Ajouter la liste, la création et l’édition en modale ou page dédiée, les tests de connexion et les états d’erreur. Prévoir les tests clavier et Playwright.
5. **MP-014 et 015 — première lecture MCP.** Construire le pool IMAP, les verrous, la reconnexion, les rôles de dossiers et l’invalidation à la désactivation ou au changement de génération. Implémenter `list_accounts`, `list_folders` et `count_messages` selon [tools.json](../contracts/tools.json). Vérifier T13 et les résultats partiels multi-comptes.
6. **MP-029 et 030 — livraison de développement.** Ces travaux peuvent commencer en parallèle des étapes précédentes. Construire l’image J1 non-root, tester le volume privé, les secrets montés et le démarrage. Les fichiers [deploy](../deploy/) sont des modèles et le Dockerfile de J0 ne livre pas J1. Compléter la CI avec intégration, tests navigateur, contrôles de sécurité, Trivy et Renovate. Préparer la recette T07–T08 derrière le proxy, puis rejouer T05–T06 sur la nouvelle image.

**Critère de sortie de J1.** Présenter au propriétaire une image de développement testée, les preuves des parcours MCP et administrateur, la gestion des comptes et la lecture des dossiers sur données synthétiques. Documenter les écarts et attendre sa validation. Aucun envoi réel ni accès à une boîte personnelle n’est requis pour J1.

## 4. Jalons suivants

| Jalon | Travaux restants |
|---|---|
| J2 · MP-016–019 | Recherche multi-comptes, lecture sans marquage, conversations, MIME, pièces jointes et capacités de transfert des clients. |
| J3 · MP-020–026 | SMTP, quotas et idempotence, brouillons, réponses, transferts, classement, dossiers, confirmations destructives et désabonnement. |
| J4 · MP-027–031 | Audit expurgé, rétention, supervision, paramètres, finalisation Docker/CI et publication GHCR multiarchitecture signée avec SBOM. |
| J5 · MP-032–033 | Recette complète, durcissement, documentation, vérification des droits et licence, puis publication stable après validation. |

## 5. Contexte privé et précautions

Le dépôt GitHub est public. Sur le poste d’origine, consulter si disponibles le rapport local `planning/04-jalon-0.md`, le prototype privé `spikes/ds/` et les paramètres locaux de recette. Ces éléments sont ignorés par Git. Ils ne seront pas présents dans un clone neuf. Les accès SSH et MCP d’infrastructure dépendent de la session de travail. Ne pas publier les valeurs de configuration, identifiants, cookies, clés ou journaux du serveur.

Conserver l’instance de recette opérationnelle jusqu’à une bascule explicitement préparée. Ne pas modifier les migrations déjà appliquées. Ne jamais journaliser de contenu mail ou de secret. Pour les évolutions IMAP, utiliser compte, dossier, UIDVALIDITY et UID. Aucun EXPUNGE global. Pour SMTP, ne jamais répéter automatiquement un envoi ambigu. Voir [les protocoles](../docs/07-protocoles.md) et [la stratégie de livraison](03-livraison.md).
