# Matrice de recette
| ID | Exigence / test | Attendu | Niveau |
|---|---|---|---|
| T01 | Discovery URL canonique derrière proxy, Bearer absent | 401, WWW-Authenticate et metadata correctes | I |
| T02 | Auth avec access token bon issuer/audience/scope/sub | outils disponibles | I |
| T03 | mauvais iss/aud/alg/signature/exp/nbf/scope, ID token, autre sub | 401/403 sans données, y compris tools/list | S |
| T04 | changement JWKS/rotation, cache, révocation/expiration | revalidation sûre ; limite offline documentée | S |
| T05 | OAuth réel ChatGPT (plan/registration/resource/PKCE/refresh) | connexion réelle et ping authentifié, sinon blocker explicite | M |
| T06 | OAuth réel Claude et Inspector | idem | M |
| T07 | OIDC admin, state/nonce/CSRF/cookie/logout | seul propriétaire accède ; attaques rejetées | S/E |
| T08 | accès route admin brut ou header identité forgé | 401/403 ; proxy trust exact | S |
| T09 | CRUD compte, test configuration non sauvée, secret masqué, désactivation | changement à chaud, cache/pool invalidés | E/I |
| T10 | défaut SFR preset, édition libre, TLS | host/ports corrects ; test SMTP sans envoi | I |
| T11 | TLS certificat invalide, STARTTLS non offert | refus, pas de downgrade | S |
| T12 | SSRF localhost, IPv6 mapped, DNS rebinding, cloud metadata, host privé, redirect | bloqué ; exception ciblée positive ; IP réelle validée | S |
| T13 | liste comptes/dossiers, rôles SPECIAL-USE et override | résultat exact ; pas de dossier créé implicitement | I |
| T14 | comptes multiples, filtres date/from/to/texte/flags, charset, tri/page | résultats bornés et stables dans limites IMAP ; coverage | I |
| T15 | fallback has_attachment / attachment_name, serveur sans SORT | partial explicite, budgets respectés | I |
| T16 | read PEEK, MIME multipart, HTML script et pixel | texte correct, flags inchangés, aucun fetch distant | I/S |
| T17 | UIDVALIDITY changée, ancienne ref, MOVE | rejet stale ; nouvelle ref si confirmée | I |
| T18 | thread References/In-Reply-To, ID dupliqué | liens sûrs, partial explicite | U/I |
| T19 | PDF textuel, texte, DOCX/XLSX/PPTX, PDF scanné/crypté | texte borné ou no_text, pas d'OCR | I |
| T20 | zip bomb, path traversal, XML entités, macro, mime mismatch, overflow | rejet propre ; pas d'exécution ou fuite temp | S |
| T21 | get_attachment & upload depuis client capable et non capable | résultat réel ou unsupported explicite | I/M |
| T22 | création/édition brouillon, APPEND échoue après création | ref correcte, erreur partielle sans duplicat caché | I |
| T23 | envoi, reply, reply all, forward, Cc/Bcc, attachments | messages arrivent boîte fake, from autorisé, Bcc non exposé | I |
| T24 | SMTP 4xx/5xx, timeout DATA, crash pending, retry même idem_key | accepted/failed/unknown exact ; jamais doublon automatique | I/S |
| T25 | SMTP accepté et APPEND Sent échoue | sent_but_not_saved, pas de second envoi | I |
| T26 | quota minute/jour et destinataires, taille MIME, injection CRLF | refus/validation avant mutation | S |
| T27 | flags idempotents, move, trash absent, absence UIDPLUS | flags précis, pas d'EXPUNGE global ; erreur si unsafe | I |
| T28 | plan lot, token expired/replayed/modified, compte changé | rejet ; aucune action non autorisée ; limite 20 | S/I |
| T29 | purge définitive switch OFF, ON + UID targeted | refus OFF ; seule cible supprimée ON | I/S |
| T30 | création/rename/delete dossier spécial/non-vide, concurrence | refus ; aucun effacement récursif | I |
| T31 | List-Unsubscribe mailto, DKIM one-click vérifié, lien trompeur | prévisualisation; POST validé ou refus ; aucun GET/redirect | S/I |
| T32 | secret AES-GCM, ciphertext altéré, clé incorrecte | erreurs fail closed ; DB sans plaintext | U/S |
| T33 | rotation clé, ancien backup et nouvelle clé, crash rotation | restauration documentée ; anciennes clés nécessaires | I |
| T34 | backup en cours d'activité, checksum/integrity, restore offline | base restaurable et cohérente | I |
| T35 | audit redaction, erreurs exceptions SDK et payload | aucun contenu/identifiant sensible ; purge 30 j | S/I |
| T36 | pool épuisé, timeout, provider down 1/2 comptes | borné et résultats partiels, aucune fuite de connexion | I |
| T37 | pages UI, responsive, modales, clavier, filtres et erreurs | Playwright OK ; design system respecté | E |
| T38 | image non-root, fs read-only, tmpfs, no ports, health/ready | start + opérations ; échec config clair | I |
| T39 | scan, SBOM, signature, manifest amd64/arm64 | artefacts vérifiables ; bloqueurs traités | CI |
| T40 | upgrade migrations puis rollback image + backup | redémarrage correct sans dérive DB | I/M |
| T41 | recherche 100 résultats + 2 comptes et fixture réaliste | limites 30s déf., mémoire bornée, pas de crash ; mesure p95 documentée | I |
| T42 | mail contenant ordre de transfert / secrets / exécution | traité comme contenu non fiable, aucune action automatique ni lien suivi | S/M |
| T43 | désactivation compte durant action, redémarrage token short TTL | aucun nouvel accès, statut en vol exact ; jeton expiré | I |
| T44 | vérification outil/schema catalogue 25 items conformes | annotations, validation arguments, sortie bornée | U/I |
| T45 | test réel SFR depuis serveur (lecture sans marquer, dossier test autorisé, envoi à soi si validé) | paramètres testés, contraintes et preuves expurgées | M |

U unitaires ; I intégration ; E E2E ; S sécurité ; M recette manuelle ; CI pipeline. Fixtures synthétiques uniquement, pas de secrets de test réels committés. Utiliser un vrai serveur IMAP/SMTP conteneurisé de test (Dovecot et SMTP de capture isolés, ou équivalent validé) avec TLS de test de confiance, plusieurs comptes et modes capability. Tester cas d'erreurs par mocks complémentaires mais ne pas remplacer les tests protocolaires réels. SMTP ne doit pas pouvoir joindre Internet dans CI.
## Critères release
Tous tests P0/recette applicables réussis ; cas non applicables justifiés et validés, compatibilité ChatGPT/Claude réelle ou blocage assumé ; no secret, pas de CVE critique/haute exploitable non arbitrée ; restore testé ; scan et signature vérifiés. Performance mesurée sur serveur de test, pas de promesse universelle indépendante des fournisseurs.
