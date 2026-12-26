# Données, API d'administration et UX
## Schéma SQLite conceptuel (migrations à écrire)
| Table | Colonnes/contraintes principales |
|---|---|
| accounts | id UUID PK, label unique, email, enabled, provider, imap_host/port/mode/username, smtp_host/port/mode/username, created_at, updated_at, generation entier, last_test_imap_status/at, last_test_smtp_status/at |
| account_secrets | account_id FK ON DELETE CASCADE, field (imap_password/smtp_password), key_id, enc_version, nonce, ciphertext, tag ; PK(account_id,field) |
| folder_overrides | account_id FK, role enum sent/drafts/trash/junk/archive, folder_path ; PK(account_id,role) |
| settings | key PK, typed_value JSON, updated_at ; liste blanche uniquement ; pas de secrets |
| audit_events | id, timestamp UTC, correlation_id, client_id_safe, tool, account_id nullable, status, error_code, count, duration_ms ; index timestamp/account ; conserver audit après suppression compte sans identifiants mail |
| mutation_intents | id, binding_hmac, owner_ref, client_ref optionnel, account_ref optionnel, state, expires_at, consumed_at ; jeton hashé ; plan reconstruit uniquement depuis mémoire ou payload présenté, aucun mail durable |
| send_operations | account_id, idem_key_hash, payload_hmac, generated_message_id, state, created_at, updated_at ; unique account + clé |
| send_quota | account_id, window_kind, window_start, count ; PK composé |
| schema_migrations | version PK, applied_at, checksum |

UID refs et messages ne sont pas des lignes DB permanentes. Les états de dossiers/caches et sessions admin sont volatils. Les idempotency et audit conservent uniquement métadonnées techniques ; durée de rétention configurable/bornee. SQLite permissions 0600, /data 0700, WAL, transactions et FK ON. Pas de données personnelles d'un autre utilisateur.

## API admin (même origine, cookies OIDC, CSRF sur writes)
| Méthode | Route | Fonction |
|---|---|---|
| GET | /api/admin/me | session propriétaire, statut sans jeton |
| GET | /api/admin/csrf | jeton anti-CSRF de la session, réponse non stockable |
| GET | /api/admin/dashboard | version, comptes, états derniers tests, erreurs récentes |
| GET/POST | /api/admin/accounts | liste expurgée / création |
| GET/PATCH/DELETE | /api/admin/accounts/:id | détails sans secret / édition / suppression config uniquement |
| POST | /api/admin/accounts/:id/test | test IMAP/SMTP sauvegardé, sans envoi |
| POST | /api/admin/accounts/test | test de configuration non enregistrée, credentials dans body TLS |
| PUT | /api/admin/accounts/:id/folders | définir dossiers spéciaux |
| GET/PATCH | /api/admin/settings | paramètres serveur non secrets et limites autorisées |
| GET | /api/admin/audit | filtres date/action/status/compte ; pagination |
| GET | /api/admin/system | état, version, profil OAuth non sensible |
| GET | /health | vivant ; minimal (version facultative, aucun détail d'identité) |
| GET | /ready | prêt, état DB/migrations/clé uniquement ; ne pas dépendre de toutes les boîtes distantes |
| GET | /auth/login,/auth/callback | flux OIDC |
| POST | /auth/logout | logout sous protection CSRF |

**État J1 (MP-012).** Disponibles : liste, création, détail, édition, suppression, les deux routes de test et `GET /api/admin/presets`. Seul le preset SFR est proposé, les autres restent à vérifier. `PATCH` accepte les champs modifiés et `generation` ; changer l’hôte ou le port d’IMAP ou SMTP exige de ressaisir le mot de passe correspondant. Les tests répondent `ok`, `auth_failed`, `tls_failed`, `unreachable` ou `blocked` par protocole, dix essais par minute. La route des dossiers spéciaux viendra avec MP-014.

PATCH utilise version/generation et refus de conflits 409. Secret omis signifie inchangé ; chaîne vide refusée sauf action explicite de remplacement par valeur valide. Supprimer compte ≠ supprimer messages ; texte confirmation explicite. Fermer connexions et invalider cache. Ne jamais echo secret formulaire dans erreur/response. Endpoints tests sont rate-limited et protégés SSRF. DTO avec schéma et champs stricts.

## Backoffice
Navigation latérale : Tableau de bord, Comptes mail, Journal d'audit, Paramètres, Système. Menu avatar : préférences éventuelles page/modale, déconnexion. Pas de preview de contenu mail.
- Dashboard : liste des comptes et état dernier test IMAP/SMTP (date visible), compteurs d'appels et erreurs récents, version ; aucun statut « connecté » inventé si dernier test ancien ; CTA ajouter compte.
- Comptes : tableau nom/adresse/fournisseur/actif/état/dernier test, actions contextuelles. Ajouter/éditer en modale ou page dédiée, sélection preset, champs séparés IMAP/SMTP et secret masqué, lien test connexion, erreurs inline, confirmation suppression. Dossier spécial override sélection à partir des dossiers réels.
- Audit : date/action/client/compte/résultat/durée, filtres, pagination ; erreurs expurgées.
- Paramètres : limites, rétention, confirmation et kill switch, changement explicite. Ne pas exposer secrets d'infrastructure ni autoriser modification issuer depuis UI.
- Système : version et schéma, runtime, état DB, cache/pool synthèse, URL MCP, issuer configuré, profil/discovery diagnostiqué sans secret, liens documentation.
Design system existant à récupérer auprès du propriétaire, aucune dépendance inventée. Règles : bouton primaire #5d80ef, danger #da4c61, texte warning #e2a137 / fond #faf0df ; boutons primary/danger/warning texte blanc selon DS et vérification contraste/accessibilité ; dropdown largeur input ; badges alignés entre lignes ; opérations en modale/page, pas de région d'édition inline. Responsive raisonnable, clavier, focus, états vide/chargement/erreur, valeurs numériques alignées.
