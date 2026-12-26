# MailPilot — Passation au prochain agent

**État au 26 décembre 2026 · Branche `develop` · Dernier commit applicatif [fa53741](https://github.com/valcriss/mailpilot/commit/fa537418e02b9925fd7187d2223e702bb1b9e017)**

**Développement arrêté à la demande du propriétaire le 26 décembre 2026.** MailPilot est retiré du serveur : SFR refuse l’adresse de l’hébergement et aucun relais n’est retenu. Ne pas redéployer ni reprendre sans nouvelle demande. Le serveur a été nettoyé (conteneurs, images, volume, secrets, routage, runner GitHub, applications Authentik) et les workflows GitHub Actions sont désactivés : une reprise repart d’une installation neuve. Le tableau et les sections ci-dessous décrivent l’état atteint avant le retrait.

| Où regarder | État au moment de la passation |
|---|---|
| [Branche develop](https://github.com/valcriss/mailpilot/tree/develop) | Code applicatif J1 sous `src/`. Le dernier push inclut MP-009. La branche locale était synchronisée avec GitHub avant rédaction de cette note. |
| [CI J1 du commit fa53741](https://github.com/valcriss/mailpilot/actions/runs/51989821891) | Succès sur runner auto-hébergé Linux x64. Le contrôle local a passé 21 tests, dont 8 sur l’administration. |
| Serveur de recette | J1 (commit ccfca7c) remplace le prototype J0 depuis le 26 décembre 2026, avec l’accord du propriétaire. Vérifié : réponses externes sans jeton, redirection vers Authentik et `ping` avec un jeton réel. La connexion interactive au backoffice est confirmée. |
| Backoffice | Authentification et écran des comptes déployés. |
| Messagerie | Stockage, API des comptes et tests de connexion IMAP/SMTP disponibles. Le pool IMAP et les outils de messagerie restent à réaliser. |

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

1. **MP-010 — terminé.** Réponses OAuth et fenêtre de révocation dans [docs/04-oauth.md](../docs/04-oauth.md#réponses-du-serveur-j1-mp-010), tests T01–T04 dans [tests/oauth.test.ts](../tests/oauth.test.ts). Vérifié sur le serveur avec Node 24, puis contre la découverte et les clés Authentik réelles avec des jetons invalides. Reste à faire : jetons réels sur le code J1 après déploiement, et refus d'une ressource étrangère à l'échange de code dans un Authentik isolé.
2. **MP-011 — terminé.** Politique dans [src/net/egress.ts](../src/net/egress.ts), connecteurs de test dans [src/net/mail.ts](../src/net/mail.ts), tests T10–T12 dans [tests/egress.test.ts](../tests/egress.test.ts) (openssl requis). Le pool IMAP (MP-014) et SMTP (MP-020) doivent repasser par la politique à chaque connexion.
3. **MP-012 — terminé.** [API des comptes](../src/api/accounts.ts), voir [le contrat](../docs/06-donnees-api-ui.md). Dossiers spéciaux avec MP-014. Recette SFR réelle à faire avec un compte autorisé.
4. **MP-013 — interface livrée.** Code dans [ui/](../ui/), servie par [src/api/ui.ts](../src/api/ui.ts). Parcours vérifié à la main dans un navigateur sur données synthétiques (ajout avec preset SFR, test, suppression, Échap). Restent les tests Playwright automatisés et la recette SFR réelle. La politique CSP autorise par empreinte le style injecté par React Aria : revérifier la console à chaque montée de version.
5. **MP-014 et 015 — première lecture MCP.** Construire le pool IMAP, les verrous, la reconnexion, les rôles de dossiers et l’invalidation à la désactivation ou au changement de génération. Implémenter `list_accounts`, `list_folders` et `count_messages` selon [tools.json](../contracts/tools.json). Vérifier T13 et les résultats partiels multi-comptes.
6. **MP-029 — image livrée, MP-030 à compléter.** [Dockerfile](../Dockerfile) construit en CI. Démarrage vérifié en isolation sur le serveur avec les émetteurs Authentik réels, un propriétaire et un secret factices, sans port publié. Restent le déploiement derrière le proxy (client OIDC d’administration, secrets, bascule de l’instance J0), les recettes T05–T08, les tests navigateur, Trivy et Renovate.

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

L’instance J0 est arrêtée et conservée sur le serveur. Retour arrière : démarrer son conteneur puis restaurer le fichier Traefik sauvegardé dans le dossier Compose de J1. La clé de chiffrement n’existe que dans les secrets du serveur : la sauvegarder hors du volume. Ne pas modifier les migrations déjà appliquées. Ne jamais journaliser de contenu mail ou de secret. Pour les évolutions IMAP, utiliser compte, dossier, UIDVALIDITY et UID. Aucun EXPUNGE global. Pour SMTP, ne jamais répéter automatiquement un envoi ambigu. Voir [les protocoles](../docs/07-protocoles.md) et [la stratégie de livraison](03-livraison.md).
