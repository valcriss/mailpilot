# Authentification et compatibilité OAuth/MCP
## Cible
MailPilot est **serveur de ressources** MCP ; il ne fabrique pas d'access tokens. Authentik est le profil de référence, autres IdP (Keycloak etc.) possibles s'ils satisfont le contrat réel. Le backoffice constitue un client OIDC séparé et confidentiel. Le seul propriétaire autorisé est la paire issuer + subject configurée explicitement au démarrage ; aucun email mutable comme identifiant d'autorisation.

## Jalon préalable obligatoire
1. Confirmer que le plan et l'interface ChatGPT utilisés autorisent réellement la connexion du MCP personnalisé ; la documentation publique distingue le support complet sur Business/Enterprise/Edu. Ne pas promettre l'accès Plus ni demander un upgrade sans validation du propriétaire.
2. Relever versions SDK/protocole et Authentik réellement disponibles. Comparer les modes : OAuth Client ID Metadata Documents (CIMD, à privilégier si support de bout en bout), client enregistré statiquement (si UI client le permet), DCR pour compatibilité. DCR est déprécié dans la révision MCP 2026-07-28 ; ne pas l'activer largement par défaut. Authentik annonce DCR depuis 2026.8 ; cela ne prouve pas à lui seul la compatibilité.
3. Tester un outil neutre (ping authentifié) en environnement recette HTTPS depuis ChatGPT, Claude, Inspector. Vérifier découverte, redirection, consentement, PKCE S256, ressource/audience, renouvellement, rejet de tokens étrangers/autres sujets, révocation/expiration. Ne pas utiliser de vrais mails dans ce spike.
4. Si l'IdP ne délivre pas de token adéquat ou si le client ne sait pas s'enregistrer : documenter le résultat, choisir un mode IdP compatible, demander décision si une passerelle d'autorisation conforme ou changement d'IdP est nécessaire. Ne pas « corriger » en désactivant les contrôles.

## Serveur de ressources
- URL canonique publique HTTPS EXTERNAL_BASE_URL + /mcp ; jamais dérivée d'un Host arbitraire. Reverse proxy de confiance explicitement configuré.
- Publier la métadonnée de ressource protégée RFC 9728 à /.well-known/oauth-protected-resource/mcp (ou URL de découverte conforme configurée), indiquer cette URL via WWW-Authenticate en 401 ; le champ resource correspond à l'URL canonique MCP.
- Exemple conceptuel :
```json
{"resource":"https://mailpilot.example.net/mcp","authorization_servers":["https://auth.example.net/application/o/mailpilot/"],"scopes_supported":["mailpilot:access"],"bearer_methods_supported":["header"]}
```
- Discovery IdP RFC 8414/OIDC ; issuer strict ; endpoints HTTPS configurés et validés, PKCE S256, redirections exactes et resource RFC 8707 ; vérifier audience dédiée à la ressource et scope mailpilot:access. Le format d'audience exact doit être validé avec le profil IdP. Aucun jeton tiers ou ID token accepté.
- JWT : algorithmes autorisés et asymétriques, signature JWKS, kid, exp/nbf/iss/aud/sub/scope, horloge bornée, clé renouvelée avec cache et refresh contrôlé. Pas de trust jku/x5u arbitraire. Access tokens opaques seulement si introspection IdP authentifiée vérifiant active, audience, issuer et subject ; sinon hors profil V1.
- 401 pour jeton absent/invalid/expiré, 403 pour identité/scope insuffisant ; ne pas divulguer comptes/identifiants. Contrôler chaque appel y compris list tools. Journaliser identité de client uniquement si claim fiable, sinon unknown.
- TTL access token recommandé 5–15 min ; refresh côté client/IdP, jamais stocké par MailPilot pour MCP. Révocation IdP dépend du mode de validation : JWT offline peut rester valide jusqu'à exp ; prévoir kill switch local et courtes durées. Aucun token n'est transmis aux serveurs IMAP/SMTP.
- Valider Origin lorsque présent selon le SDK et les exigences transport, CORS fermé par défaut, pas de confiance dans un proxy non déclaré. Accepter les clients non navigateur sans Origin si Bearer valide.

### Réponses du serveur J1 (MP-010)

| Situation | Statut | En-tête |
|---|---|---|
| Bearer absent | 401 | `WWW-Authenticate` avec `resource_metadata` et `scope` |
| Jeton invalide ou expiré, ID token | 401 | même challenge, `error="invalid_token"` |
| Propriétaire reconnu, scope insuffisant | 403 | même challenge, `error="insufficient_scope"` |
| Autre sujet | 403 | aucun challenge, se reconnecter avec le même compte ne change rien |
| Clés JWKS indisponibles après expiration du cache | 503 | `Retry-After: 30` |

Les clés sont gardées cinq minutes au plus. Un identifiant de clé inconnu provoque au plus un rechargement toutes les trente secondes. Pendant une panne de l'IdP, les appels restent acceptés tant que le cache est frais, puis refusés.

**Fenêtre résiduelle.** La validation est locale : une révocation dans l'IdP, ou la suppression d'une session, ne coupe pas un jeton déjà émis avant son expiration, soit dix minutes au maximum. Une clé de signature retirée reste acceptée cinq minutes au maximum. Pour couper immédiatement l'accès, arrêter le service.

**Distinction access token / ID token.** Elle repose sur les claims `uid`, `azp` et `scope` du profil Authentik, les ID tokens partageant audience et `typ`. Toute modification des mappings Authentik impose de rejouer T03 avec des jetons réels.

## Backoffice
- OIDC Authorization Code + PKCE, client confidentiel dédié, callback exact /auth/callback, state/nonce, validation ID token par bibliothèque et owner policy identique. Session côté serveur avec identifiant opaque aléatoire : stockage temporaire (perte au redémarrage acceptée), TTL inactivité 30 min et absolu 8 h proposés ; rotation après login. Cookie __Host- préfixé, Secure, HttpOnly, SameSite=Lax, Path=/ ; CSRF sur toutes mutations, contrôle Origin. Logout local et logout IdP si support. Stocker uniquement éléments nécessaires à la session, jamais refresh token inutile.
- Configuration de l'owner par paire immuable via secret/config de bootstrap ; pas de création automatique du premier utilisateur. Si subject mappé différemment entre clients, définir mapping explicite vérifié à la recette, pas de rapprochement par email.

## Parcours administrateur MP-009

Configurer le client confidentiel avec le flux code, la méthode client_secret_basic, le scope openid et le callback HTTPS exact PUBLIC_BASE_URL suivi de /auth/callback. Le service utilise ADMIN_OIDC_ISSUER et ADMIN_OWNER_SUBJECT, avec OWNER_SUBJECT comme valeur de repli quand les deux applications partagent le même sujet. L’IdP doit annoncer RS256, S256 et des points de terminaison HTTPS sur la même origine que cet issuer. Le serveur vérifie la signature de l’ID token via JWKS. La MFA reste pilotée par le flux Authentik.

1. Naviguer vers `/auth/login`. Le serveur prépare une transaction valable cinq minutes, liée au navigateur par un cookie opaque. Le callback vérifie state, nonce, PKCE et identité et consomme la transaction avant l’échange réseau.
2. Après connexion, `/admin` mène provisoirement à `/api/admin/me`. Seuls le statut et le rôle sont exposés. Le navigateur reçoit un identifiant de session renouvelé, temporaire et indépendant de l’accès MCP. Le serveur ne conserve aucun jeton OAuth en session.
3. Lire `GET /api/admin/csrf` depuis la même origine. Garder la valeur csrfToken en mémoire. Pour toute écriture, envoyer cette valeur dans `X-CSRF-Token` et laisser le navigateur définir Origin. Une session absente ou expirée renvoie 401, un contrôle CSRF ou Origin refusé renvoie 403.
4. Appeler `POST /auth/logout` avec ces mêmes protections et `Accept: application/json`. La session locale est invalidée immédiatement. En cas de réponse JSON, naviguer vers logoutUrl sans transférer les en-têtes de la requête. Sans point de déconnexion IdP, la réponse est 204. Sans demande JSON et avec un point de déconnexion, le serveur répond par une redirection 303.

La mémoire est limitée à 256 transactions en attente et 32 sessions. Une limite atteinte renvoie 429. Les sessions expirent après 30 minutes sans activité et au plus tard après huit heures par défaut. Redémarrer le service invalide toutes les sessions locales. Ne pas journaliser les cookies, paramètres de callback, en-têtes CSRF ou réponses contenant des jetons, y compris au niveau du proxy.

Les tests T07 et T08 utilisent une découverte, un échange de code et des signatures de test contrôlés. Pour la recette réelle, vérifier en navigateur le consentement, le flux MFA du propriétaire, le refus d’un second compte et la déconnexion Authentik derrière le proxy HTTPS.
