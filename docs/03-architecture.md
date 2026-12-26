# Architecture technique
```mermaid
flowchart LR
  C[ChatGPT / Claude / Client MCP] -->|HTTPS / MCP + Bearer| T[Traefik]
  U[Navigateur admin] -->|HTTPS| T
  C <-->|OAuth / PKCE| I[IdP externe]
  U <-->|OIDC / PKCE| I
  T --> F[Fastify / Node / conteneur unique]
  F --> M[Adaptateur SDK MCP]
  F --> W[Backoffice intégré]
  F --> A[Auth et policy]
  A -->|Discovery/JWKS ou introspection| I
  M --> S[Services mail]
  W --> S
  S --> P[Pool IMAP / SMTP TLS]
  P --> X[SFR / OVH / serveurs tiers]
  F --> D[(SQLite /data)]
  F --> K[Clé externe read-only]
  S --> R[Cache RAM / tempfs borné]
```
## Stack et organisation proposée
Node.js LTS supporté au démarrage (verrouiller version et digest build), TypeScript strict, Fastify, SDK MCP officiel version stable épinglée ; ImapFlow, Nodemailer, MailParser. SQLite avec driver maintenu, migrations SQL versionnées, requêtes paramétrées. React + Vite pour backoffice (assets compilés servis par Fastify, pas de frontend runtime distinct), design system propriétaire une fois identifié. Vitest, Playwright, testcontainers ou Compose. Gestion packages npm avec lockfile vérifié. Bibliothèque OIDC/JOSE maintenue, pas de crypto protocolaire artisanale.

```text
src/
  config/            # env validées, secrets file, config IdP
  auth/              # OIDC web, OAuth RS, owner policy, sessions
  mcp/               # transport, schémas, outils, erreurs
  mail/
    domain/          # DTOs, références, règles
    imap/            # pool, dossiers, recherche, MIME, flags
    smtp/            # transport, brouillons, suivi envoi
    attachments/     # parsing/text extraction et limites
  security/          # egress, confirmation, quotas
  storage/           # SQLite, migrations, secrets, audit
  admin/             # API interne web, contrôleurs
  cli/               # keygen, rotate, backup, restore
  ui/                # SPA
tests/{unit,integration,e2e,security}/
deploy/
```

## Frontières et règles
- Routes /mcp, découverte OAuth distincte, /admin, /api/admin, /auth/*, /health. Auth par défaut hors routes explicitement publiques. Aucun accès IMAP direct depuis navigateur.
- Transport MCP stateless si SDK/client compatible ; sinon sessions en mémoire isolées par identité, vérification Bearer à chaque requête, TTL et limites. Pas de token dans URL. Compatibilité Streamable HTTP négociée, SSE historique exclu (streaming prévu par le transport moderne possible).
- DB unique WAL et busy_timeout ; migrations transactionnelles hors requêtes, verrou processus, sauvegarde préalable. Mono-réplique, pas de partage NFS de la DB.
- Cache RAM borné LRU/TTL par compte/dossier/requête ; compteur de génération de compte ; invalidation lors des mouvements/flags/config et erreur UIDVALIDITY ; ne jamais se fier au cache pour mutation. Pas de cache de secrets ou de corps en clair au-delà de l'opération.
- Pool par compte borné, emprunt exclusif/lock mailbox par connexion, délai acquisition, fermeture sur désactivation, backoff avec jitter ; pas de retries aveugles sur mutation. SMTP : échec réseau après DATA entraîne statut indéterminé.
- Nettoyer fichiers temporaires à chaque requête même en exception, et au démarrage ; /tmp ou tmpfs borné, pas de fichiers de pièces jointes dans /data.
- Timeout par étape réseau et budget scan/parse ; circuit breaker par compte si fournisseur indisponible ; erreur n'empêchant pas de lire les autres comptes.
- Identifiants opaques encodant compte UUID, chemin dossier exact, UIDVALIDITY, UID. Validés côté serveur et non considérés comme autorisation. Ne jamais accepter de numéro de séquence ni retrouver par objet/date si référence périmée.
- IMAP recherche selon capacité SORT, THREAD, ESEARCH, UTF8, MOVE, UIDPLUS, CONDSTORE ; tester alternatives. Pas d'EXPUNGE global ; corbeille non disponible = erreur, pas de suppression implicite.
- Lister limites de sémantique IMAP : recherche corps/charset variable, flags spécifiques serveur, taille/transfert MIME, absence de dossiers standard, pas d'atomicité multi-mailboxes. Signaler partial et coverage.
