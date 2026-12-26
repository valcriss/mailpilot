# Stratégie CI/CD et exploitation
## GitHub
Dépôt public cible (nom/slug/owner à vérifier, pas créé). Branche main protégée, PR obligatoires, versionnement SemVer, Conventional Commits et changelog. Licence MIT cible ; confirmer détenteur du copyright avant publication, inclure LICENSE et notices des dépendances/DS.
## Workflows GitHub Actions à construire
- Runners GitHub Actions auto-hébergés (self-hosted). Vérifier les labels disponibles avant de cibler les jobs. Isoler les PR non fiables sur des runners éphémères sans accès au réseau de production ni aux secrets.
- PR : permissions minimales (contents read), npm ci, typecheck, lint, unitaires, schémas MCP, intégration mail local et IdP test, Playwright, tests sécurité, migration et backups, build image, Trivy filesystem/image. Pas de secrets prod ni workflow pull_request_target exécutant du code non fiable.
- main : mêmes gates, image dev avec SHA et build multiarch amd64/arm64 ; tests smoke sur chaque arch (arm émulé acceptable en CI, documenter réel). Publier GHCR uniquement si succès.
- tag vX.Y.Z : version cohérente package/release, build reproductible/pin action SHA et base digest, Trivy et tests, SBOM SPDX/CycloneDX, signature Cosign keyless OIDC de l'identité workflow, provenance, manifest digest. Tag version immuable et latest seulement pour stable ; prérelease rc/dev ne touche pas latest ; GitHub Release avec notes et limites.
- Renovate : mises à jour régulières avec groupements et CI, pas d'auto-merge majeure ou mise à jour critique sans review. Actions et images épinglées ; rotater clés/permissions si incident.
- Exécuter scans sur cibles multiarch, rapporter CVE haute/critique ; blocage release sauf exception documentée, limitée dans temps, validée par propriétaire. Pas de contournement par ignore générique.
## Checklist de livraison
1. Jalons validés, tests et docs à jour, packages DS autorisés.
2. Nom/namespace GitHub et marque vérifiés.
3. Pas de contenu utilisateur dans images ou tests.
4. Compose parse et déploiement sur instance de recette derrière HTTPS ; rollback et restore vérifiés.
5. Documentation IdP réelle : discovery, client mode, callback exact, owner/sub/aud, refresh et limites de révocation.
6. Recette clients réelle, scope et capacités binaire validés.
7. Publier GHCR signé avec SBOM et documentation de vérification pin digest.
8. Déployer chez le propriétaire seulement avec accord et secrets injectés localement. Pas de secrets dans chat, ni copie en clair des credentials.
## DoD documentaire
README d'installation courte, exemple Traefik/Auth/standalone, configuration et dépannage, catalogue MCP généré, sécurité/menace, backup/restore et rotation, changelog, liste capacités dépendantes fournisseur/client, licence MIT.
