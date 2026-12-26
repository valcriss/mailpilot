# Backlog de développement et ordonnancement
Les points sont relatifs (1,2,3,5,8), non des jours ni une promesse de délai. Un développeur/agent peut prendre une tranche verticale avec tests. Le propriétaire valide chaque jalon. Les IDs sont des tickets à créer ultérieurement (pas de création GitHub faite).
| ID | Travail | Priorité | Dépendances | Points | Définition de fini |
|---|---|---|---|---:|---|
| MP-001 | Spike version/transport MCP + ping HTTPS | P0 | — | 3 | client SDK/Inspector OK |
| MP-002 | Spike Authentik, discovery/resource, CI auth test | P0 | 001 | 5 | jetons valides/refus invalides et owner |
| MP-003 | Recette ChatGPT et Claude avec ping et parcours IdP | P0 | 002 | 3 | résultat documenté, blocage explicite si non support |
| MP-004 | Initialiser Git, TypeScript strict, lint, test, npm lock | P0 | 001 | 2 | lint/build/tests verts |
| MP-005 | Identifier DS et installer package exact | P0 | — | 2 | composants accessibles et version épinglée, sinon décision |
| MP-006 | Configuration runtime et trusted proxy, validation | P0 | 004 | 3 | config fail closed, secret file support |
| MP-007 | SQLite migrations, repos typés, contraintes | P0 | 004 | 3 | migrations et rollback test |
| MP-008 | AES-GCM, keygen, rotation/backup CLI | P0 | 006,007 | 5 | tests clés incorrectes, rotation et restore |
| MP-009 | OIDC admin et owner guard, CSRF/session | P0 | 002,006 | 5 | tests sécurité session/subject |
| MP-010 | Auth RS MCP, metadata, standard errors | P0 | 002,006 | 5 | MCP transport protégé, redécouverte |
| MP-011 | Egress SSRF, DNS pin, TLS, limits | P0 | 006 | 5 | tests DNS/IPv6/cert ; pas de bypass |
| MP-012 | DTO/API accounts + presets vérifiés + tests protocoles | P0 | 007,008,009,011 | 5 | CRUD et test sans mail |
| MP-013 | UI comptes/modales, navigation, tests connexion | P0 | 005,009,012 | 5 | scénario SFR manuel en recette |
| MP-014 | Pool IMAP, cache, capabilities, refs stables | P0 | 011,012 | 5 | lock, UIDVALIDITY, reconnect, disable |
| MP-015 | list_accounts/folders/counts | P0 | 010,014 | 3 | coverage, refus token |
| MP-016 | Search avancé, pagination/coverage, fallback borné | P0 | 014,015 | 8 | filtres et multi-compte, partial |
| MP-017 | Read, PEEK, MIME texte, threads | P0 | 016 | 5 | flags inchangés, injection neutralisée |
| MP-018 | Parser pièces jointes isolé, limites/extraction | P1 | 017 | 8 | PDF/Office/texte et archives/pièges |
| MP-019 | Transfert binaire MCP et entrée upload | P1 | 018,003 | 5 | client capable/unsupported testé |
| MP-020 | SMTP/enveloppe, idempotency, quotas, state | P0 | 011,012,007 | 8 | accepted, unknown, no retry |
| MP-021 | Brouillons APPEND/update/send + Sent | P1 | 014,020 | 5 | flags/dossiers, failure partial |
| MP-022 | Reply/forward + attachments | P1 | 018,020,021 | 5 | références et destinataires exacts |
| MP-023 | Flags/move/trash et fallback safe | P1 | 014 | 5 | MOVE/UIDPLUS, refus global expunge |
| MP-024 | Dossiers create/rename/delete vide, overrides | P1 | 014,012 | 3 | protégés/vides testés |
| MP-025 | Plans de mutation, confirm, kill switch | P0 | 023,024,007 | 5 | token replay/mismatch/TTL, UID recheck |
| MP-026 | Désabonnement mailto + RFC8058 vérifié | P1 | 020,025,011 | 5 | no GET, DKIM et egress, unsupported safe |
| MP-027 | Logs audit/redaction, rétention, health/ready | P0 | 007,010 | 3 | pas de contenu/secret, purge |
| MP-028 | Dashboard, audit, paramètres, système | P1 | 013,027 | 5 | tests Playwright |
| MP-029 | Docker multi-stage non-root, Compose, migration | P0 | 004,006,007 | 3 | un conteneur + volume, boot |
| MP-030 | CI unit/integration/e2e/security, Trivy/Renovate | P0 | 004,029 | 5 | PR gates, secrets fictifs |
| MP-031 | Release GHCR, multiarch, Cosign, SBOM, changelog | P1 | 030 | 5 | provenance/versions/rollback |
| MP-032 | Recette complète, hardening et doc exploitation | P0 | 013–031 | 5 | matrice contrôlée, SFR test autorisé, ChatGPT/Claude |
| MP-033 | Release stable après recette validée | P0 | 032,003 | 2 | aucun bloqueur critique ou fonction manquante cachée |

## Jalons
- **J0 : faisabilité** MP-001–003 + DS MP-005. Décision poursuivre/adapter IdP/plan/clients. Ne pas traiter une simulation locale comme preuve.
- **J1 : socle déployable** MP-004,006–015,029–030 ; première image dev, accounts et lecture dossiers, pas de mails réels.
- **J2 : lecture utile** MP-016–019 ; search/read/thread/attachments avec limites réelles.
- **J3 : écriture sûre** MP-020–026 ; ne pas exposer les outils d'écriture tant que leurs protections ne sont pas prêtes.
- **J4 : supervision et industrialisation** MP-027–031 ; tests continus dès premières branches.
- **J5 : V1** MP-032–033. Tous les choix validés sont des cibles V1, aucune feature silently postponed. Si transfert binaire client, désabonnement ou OAuth ne peuvent pas être supportés, exposer capacités exactes et obtenir arbitrage avant de déclarer V1 terminée.

## Définition de fini commune
Code revu, typé, tests pertinents, doc à jour, pas de vulnérabilité critique non résolue, pas de secrets, migrations reproductibles, logs safe, UX erreur compréhensible. Les actions de recette SFR réelles sont limitées à un dossier de test et mails explicitement autorisés ; utiliser fixtures synthétiques par défaut.
