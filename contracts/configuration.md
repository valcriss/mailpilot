# Contrat de configuration
Variables d'environnement lues et validées au démarrage (noms proposés, à maintenir stables).
| Variable | Obligatoire | Détail |
|---|---|---|
| PUBLIC_BASE_URL | oui | URL HTTPS canonique sans slash final |
| PORT | non | 3000 interne |
| DATA_DIR | non | /data |
| OAUTH_ISSUER | oui | issuer exact (discovery autorisée) |
| OAUTH_AUDIENCE | oui | audience dédiée compatible IdP et /mcp, vérifiée |
| OAUTH_SCOPE | non | mailpilot:access |
| OWNER_SUBJECT | oui | sujet immutable autorisé, même issuer ; bootstrap hors UI |
| ADMIN_OIDC_CLIENT_ID | oui | client confidentiel distinct |
| ADMIN_OIDC_CLIENT_SECRET_FILE | oui | chemin secret monté |
| MASTER_KEY_FILE | oui* | base64 stricte 32 bytes ; *ou MASTER_KEY env (mutuellement exclusifs) |
| TRUST_PROXY | oui si proxy | adresse/réseau explicite de confiance, pas true global |
| LOG_LEVEL | non | info |
| ALLOW_PRIVATE_MAIL_ENDPOINTS | non | exceptions séparées hôte exact/CIDR/ports, JSON strict ; vide par défaut |
| ADMIN_SESSION_IDLE_SEC | non | 1800 |
| ADMIN_SESSION_MAX_SEC | non | 28800 |

L'URL canonique /mcp dérive de PUBLIC_BASE_URL ; redirect_uri backoffice /auth/callback. Tous les secrets proviennent de fichiers ou env, jamais du front. Les réglages métier éditables se trouvent en DB (valeurs initiales docs/01). Contrôles opérationnels non négociables (TLS, limites hard, auth, SSRF, révocation locale) non modifiables depuis l'UI. Configuration des comptes via UI uniquement.
