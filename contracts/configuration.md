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
| ADMIN_OIDC_ISSUER | oui | issuer exact du client web, potentiellement distinct du MCP |
| ADMIN_OWNER_SUBJECT | non | sujet vérifié pour cet issuer, OWNER_SUBJECT par défaut si commun |
| ADMIN_OIDC_CLIENT_ID | oui | client confidentiel distinct |
| ADMIN_OIDC_CLIENT_SECRET_FILE | oui | chemin secret monté |
| MASTER_KEY_FILE | oui* | base64 stricte 32 bytes ; *ou MASTER_KEY env (mutuellement exclusifs) |
| TRUST_PROXY | oui si proxy | adresse/réseau explicite de confiance, pas true global |
| LOG_LEVEL | non | info |
| ALLOW_PRIVATE_MAIL_ENDPOINTS | non | exceptions séparées hôte exact/CIDR/ports, JSON strict ; vide par défaut |
| ADMIN_SESSION_IDLE_SEC | non | 1800 |
| ADMIN_SESSION_MAX_SEC | non | 28800 |

L'URL canonique /mcp dérive de PUBLIC_BASE_URL ; redirect_uri backoffice /auth/callback. Tous les secrets proviennent de fichiers ou env, jamais du front. Les réglages métier éditables se trouvent en DB (valeurs initiales docs/01). Contrôles opérationnels non négociables (TLS, limites hard, auth, SSRF, révocation locale) non modifiables depuis l'UI. Configuration des comptes via UI uniquement.

## État du premier incrément J1

Le profil Authentik utilise une audience et un client MCP égaux à l’URL canonique /mcp. La découverte OIDC doit annoncer le même issuer et des clés JWKS de même origine. Le propriétaire du backoffice est configuré séparément pour les installations à issuer par application. Vérifier les deux sujets avant activation du backoffice.

TRUST_PROXY accepte une adresse IP ou un CIDR explicite, sans /0. En son absence aucun proxy n’est approuvé. ALLOW_PRIVATE_MAIL_ENDPOINTS est une liste JSON stricte, par exemple `[{"host":"mail.lan","cidr":"192.168.5.10/32","ports":[993,465]}]`. Chaque entrée ouvre un nom exact, un réseau contenu dans les plages privées (RFC 1918, 100.64.0.0/10 ou fc00::/7) et les ports listés. La boucle locale, le lien local et les adresses de métadonnées cloud restent refusés. Les sessions appliquent les deux délais configurés. Le niveau de journalisation est validé mais le service de journalisation reste à intégrer.
