# Registre des décisions validées
| # | Choix | Décision |
|---|---|---|
| 1 | C | OAuth/OIDC externe générique, Authentik de référence |
| 2 | B | Backoffice web intégré, configuration des comptes à chaud |
| 3 | B | Backoffice OIDC externe uniquement |
| 4 | A | Mono-utilisateur, multi-comptes ; une instance par utilisateur |
| 5 | A | Accès complet à tous les comptes configurés, sous réserve des protections globales |
| 6 | C | Gestion complète des mails, dossiers, opérations groupées et désabonnement |
| 7 | C | Mot de passe normal ou d'application IMAP/SMTP ; architecture extensible OAuth fournisseur |
| 8 | C | Interrogation directe, cache temporaire et pool de connexions |
| 9 | C | AES-256-GCM, clé fichier/secret Docker ou env, génération et rotation |
| 10 | B | Presets et manuel, tests IMAP et SMTP, validation TLS obligatoire |
| 11 | C | Pièces jointes complètes, extraction PDF/texte/Office, pas d'OCR/antivirus intégré |
| 12 | C | Métadonnées de risque MCP, protections backend, confirmation en deux appels |
| 13 | B | Administration, supervision, design system Backoffice |
| 14 | B | Logs JSON, audit SQLite, rétention, health ; aucun Sentry/Prometheus obligatoire |
| 15 | B | CLI sauvegarde/restauration SQLite et intégrité, clé sauvegardée séparément |
| 16 | C | MCP standard, Streamable HTTP uniquement ; tests ChatGPT, Claude et Inspector |
| 17 | B | Durcissement backend et conteneur |
| 18 | C | Unitaires, intégration, E2E, tests sécurité, Trivy, Renovate |
| 19 | C | GHCR amd64/arm64, stable/préversion, Cosign, SBOM, migrations et rollback |
| 20 | C | Recherche avancée multi-dossiers/comptes optimisée IA |
| 21 | B | MIT, dépôt et images publics |
| 22 | — | Nom retenu : MailPilot |

## Hors périmètre V1
Multi-utilisateur/RBAC par compte ou par client, webmail complet, synchronisation/indexation durable, OAuth aux serveurs mail eux-mêmes, IMAP IDLE/push, OCR, antivirus local, intelligence artificielle intégrée, SSE historique, ordonnanceur de backup, haute disponibilité, API Gmail/Graph natives.

## Paramètres de conception proposés (non arbitrés)
Cache 60 s, audit 30 j, 2 connexions par compte, 50 résultats/page, maximum 100, scan local 500 messages maximum par requête, 30 s de délai outil (exceptions documentées), 10 messages/minute et 100/jour en SMTP par compte, 50 destinataires maximum par mail, pièces jointes 10 MiB/fichier et 20 MiB cumulés avant encodage, 20 écritures/opération, suppression définitive globalement désactivée initialement, jeton de confirmation 120 s. Ces seuils sont réglables dans des limites serveur ; ajuster après recette. Tous les contrôles sont indépendants du choix « accès complet ». Le choix 5 n'implique pas que les clients puissent contourner le kill switch de suppression.
