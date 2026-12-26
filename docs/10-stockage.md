# Stockage et maintenance J1

Le service utilise SQLite local avec Node 24, journal WAL, clés étrangères et verrou de processus. Une seule instance ouvre le magasin en écriture. Utiliser un répertoire privé dédié, mode 0700, sur un système de fichiers local. Le processus doit pouvoir créer des fichiers en mode 0600. Aucune base sur NFS.

Les comptes et les correspondances de dossiers sont séparés des mots de passe. Seuls les secrets IMAP et SMTP sont chiffrés. Les autres paramètres, dont les adresses et identifiants, restent lisibles dans le fichier. Protéger la base et ses sauvegardes comme des données personnelles. Le dépôt ne contient aucune clé.

## Premier démarrage

Exemple sur l’hôte de maintenance, avec des chemins à adapter. Préparer les répertoires avec le même compte système que le service. Conserver les clés en dehors du volume SQLite et des sauvegardes.

```sh
npm ci --ignore-scripts
npm run build
umask 077
export DATA_DIR=/data
export MASTER_KEY_FILE=/secure/mailpilot/master.key
npm run storage -- keygen "$MASTER_KEY_FILE"
```

La commande crée une clé aléatoire de 32 octets en base64, sans écrasement. Le processus applicatif charge la clé en lecture seule. La variable MASTER_KEY est une alternative exclusive. Renseigner les autres [paramètres](../contracts/configuration.md) puis démarrer le service. Le premier démarrage crée la base et mémorise un identifiant dérivé de la clé. Les démarrages suivants contrôlent la clé, les secrets et les migrations. Les données associées authentifiées lient chaque secret à son compte, son champ, sa version et son identifiant de clé.

## Vérification et sauvegarde

```sh
npm run storage -- check
npm run storage -- backup /backups/avant-maintenance.sqlite
```

Le contrôle ouvre la base en lecture seule. La sauvegarde en ligne utilise l’API de sauvegarde SQLite puis vérifie la copie et écrit une somme SHA-256 adjacente. Utiliser à chaque fois un nouveau chemin. Protéger les deux fichiers ensemble. La somme détecte les erreurs de copie mais ne garantit pas la provenance. Utiliser uniquement des sauvegardes de confiance.

## Rotation hors ligne

Arrêter le service. Opérer sur l’hôte ayant accès au répertoire de la clé en écriture, avec MASTER_KEY_FILE pointant vers un fichier ordinaire privé. Le montage applicatif reste en lecture seule. Disposer d’une copie sécurisée de la clé actuelle.

```sh
npm run storage -- rotate /backups/avant-rotation.sqlite
npm run storage -- check
```

La rotation conserve l’ancienne clé dans le fichier suffixé .previous, prépare .next, sauvegarde sous l’ancienne clé, réécrit tous les secrets en transaction puis remplace le fichier actif par renommage atomique. Les deux opérations, SQLite et système de fichiers, ont des points de validation distincts. Recréer le conteneur après le changement si un fichier individuel est monté. Archiver .previous séparément de la sauvegarde avant la prochaine rotation.

En cas d’interruption, conserver les fichiers et maintenir le service arrêté. Exécuter check avec la clé active. Si elle échoue, tester la clé en attente avec `MASTER_KEY_FILE="$MASTER_KEY_FILE.next" npm run storage -- check`. Si seule cette dernière correspond, terminer le renommage dans le même répertoire en conservant .previous. Si la clé active fonctionne, vérifier l’état des copies avant toute nouvelle rotation. Si aucune clé ne fonctionne, restaurer une sauvegarde vérifiée avec sa clé d’origine.

## Restauration et retour à une version antérieure

Utiliser un nouveau répertoire privé sans base existante. Pour une sauvegarde antérieure à la rotation, sélectionner l’ancienne clé. La commande refuse de remplacer un fichier existant et contrôle la somme, les contraintes, les versions et les secrets avant publication.

```sh
export DATA_DIR=/restore/mailpilot
export MASTER_KEY_FILE=/secure/archive/master.key
npm run storage -- restore /backups/avant-rotation.sqlite
npm run storage -- check
```

Après vérification, basculer le volume et la clé ensemble. Pour revenir à une version antérieure, utiliser la sauvegarde préalable avec la version applicative correspondante. Ne jamais modifier les migrations déjà appliquées. Ajouter une entrée à la suite du tableau dans src/storage/migrations.ts. Une future migration sur une base existante déclenchera une sauvegarde locale préalable, à exporter vers un stockage protégé.
