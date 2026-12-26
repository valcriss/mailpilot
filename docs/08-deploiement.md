# Déploiement cible
## Préconditions
- Serveur Docker Engine/Compose récent, reverse proxy HTTPS (Traefik de référence), DNS, réseau externe attitré, accès sortant vers IdP et IMAP/SMTP. Pas d'ouverture directe du conteneur.
- Compte propriétaire identifié OIDC issuer+subject ; provider/client MCP et client backoffice séparés. Réaliser le jalon de compatibilité avant utilisation réelle.
- Image GHCR publiée et tag stable signé ; les fichiers deploy/ sont des modèles à compléter par les agents. Aucun tag supposé disponible aujourd'hui.
## Installation cible après publication
1. Créer le répertoire, copier docker-compose.yml et .env.example en .env ; adapter URL, issuer, subject, noms IdP, réseau, entrypoint, digest/tag.
2. Générer 32 octets de clé avec commande CLI (ou openssl rand -base64 32) vers fichier privé chmod 0600. Préparer client secret OIDC en fichier séparé. Volume /data inscriptible par UID 10001, clés lisibles par ce seul UID ; secrets Compose fichier monté : vérifier effectivement droits/owner (Compose local n'applique pas toujours uid/gid/mode).
3. Vérifier config via docker compose config (ne pas l'envoyer publiquement). Vérifier signature et provenance de l'image avant pull/up.
4. docker compose up -d. Vérifier docker compose ps, health, logs expurgés. Visiter /admin puis ajouter compte et tester.
5. Connecter clients MCP à URL /mcp, suivre consentement IdP, exécuter test neutre, confirmer lecture. Ne pas activer suppression définitive avant recette.
## Sans Traefik
Utiliser compose.local.example.yml (standalone) publié sur 127.0.0.1 uniquement, avec reverse proxy HTTPS générique vers ce port ; configurer canonical HTTPS URL et proxy trust approprié. Ne jamais exposer HTTP brut en production. Alternative Caddy/Nginx documentée par implémentation ; streaming non bufferisé et timeouts adéquats.
## Upgrade et rollback
- Avant update : vérifier signature/digest, notes migrations et compat, docker compose exec mailpilot mailpilot backup --out /data/backups/pre-upgrade.sqlite (CLI à développer). Exporter backup vers stockage privé, sauvegarder clé correspondante séparément.
- Fixer tag/digest cible, pull, up, vérifier readiness et test lecture. Migrations transactionnelles, refus démarrage si DB trop récente.
- Retour : arrêter application, restaurer backup antérieur avec clé correspondante si migration non rétrocompatible, pointer image précédente signée, redémarrer. Ne jamais lancer deux versions en parallèle sur même DB.
- Restauration hors service via conteneur CLI temporaire ou maintenance, valider checksum et PRAGMA integrity_check, remplacer DB atomiquement sans anciens fichiers WAL/SHM, contrôler schema et clé avant démarrage. Outil refuse écrasement sans confirmation explicite.
