# Journal des modifications

## En développement — J1

- Une connexion expirée ou refusée affiche un message et un lien pour recommencer au lieu d’une page vide.
- MP-029 — image non-root de développement, volume `/data` privé, construite en CI.
- MP-013 — interface des comptes avec le design system Backoffice 0.3.3 : liste, ajout, édition, test et suppression confirmée.
- MP-012 — API d’administration des comptes, preset SFR et tests de connexion sans envoi ni enregistrement obligatoire.
- MP-011 — politique des connexions sortantes (SSRF, DNS, exceptions privées), TLS obligatoire et tests de connexion IMAP/SMTP sans envoi.
- MP-010 — erreurs OAuth distinctes (`invalid_token`, `insufficient_scope`, 503 si les clés sont indisponibles) et tests de redécouverte, rotation et expiration.
- MP-009 — connexion administrateur OIDC avec PKCE, sessions serveur et protection CSRF des mutations.
- Stockage SQLite des comptes, migrations transactionnelles et secrets AES-256-GCM.
- Commandes de génération de clé, sauvegarde, restauration, contrôle et rotation hors ligne.

- Ajout du serveur Fastify, du contrôle de configuration et du workflow de vérification TypeScript.
- Reprise du profil OAuth du prototype avec découverte OIDC, validation JWKS et accès au seul outil ping.
- Séparation des paramètres OIDC du backoffice et du serveur MCP.

## J0 — validé

- Recette du ping authentifié avec ChatGPT, Claude et MCP Inspector.
