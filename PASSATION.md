# PASSATION : LEON

Mise à jour : 2026-12-01

## État du projet

- LEON est en production sur leon.direct (NAS Synology DS718+, Docker, Cloudflare Tunnel), 5 utilisateurs et 2 comptes de test.
- La lecture ne sert que des fichiers préparés d'avance (pré-transcodage). Le transcodage en temps réel n'existe plus.
- Étape A terminée le 2026-12-01 : le NAS n'est plus saturé par l'admin (charge de 108 revenue sous 2), tous les services exigent une connexion, l'inscription publique est fermée, le site force le chiffrement, les tests automatiques fonctionnent.
- Reste à faire, dans l'ordre : automatisation du circuit, invitations depuis l'admin (A3), puis étapes B à F.
- Aucun changement en attente de mise en ligne.

## Règles de production

- Tout ce qui arrive sur la branche `main` de GitHub est en production en 5 minutes environ (GitHub Actions puis Watchtower). Les sessions travaillent sur une branche à part et ne fusionnent jamais elles-mêmes.
- Mise en ligne aux heures creuses, après avoir vérifié que personne ne regarde.
- Noter la version en service avant chaque mise en ligne (badge de version du tableau de bord admin) pour pouvoir revenir en arrière.
- Aucune suppression sur le NAS sans liste validée par Lionel. Aucun film existant retranscodé.
- Fusion : par défaut la session fusionne elle-même sa pull request quand les tests sont verts, puis remet `main` à jour. Pour les changements sensibles (connexion, données des utilisateurs, lecture), le prompt le précise : la session ne fusionne pas, l'orchestration relit et Lionel fusionne.
- Chaque tâche commence par : `git checkout main`, `git pull`, création de la branche, puis enregistrement des fichiers de suivi en attente.

## Plan

- Étape A : protéger et désengorger. A1 calcul de taille, A2 connexion obligatoire sur les services ouverts.
- A3 (après A2) : inviter un utilisateur depuis l'admin de LEON, par courriel, sans passer par Supabase. L'inscription publique reste fermée.
- Étape B : alléger la lecture (service des morceaux, réglages du lecteur).
- Étape C : transcodage (HEVC par la puce graphique, pause quand quelqu'un regarde, plafond 1080p, morceaux de 6 secondes pour les nouveaux films, mises à jour de nuit).
- Étape D : ménage du code, puis inventaire du NAS en lecture seule.
- Étape E : refonte de l'admin (4 entrées : Tableau de bord, Médiathèque, Transcodage, Personnes), à l'identité Pixel Poule (compétence `brand-pixel-poule` à charger avant toute maquette).
- Étape F : mise à l'identité Pixel Poule du front (pages vues par les utilisateurs), après l'admin.
- Plus tard : mise à jour et redémarrage du NAS, montée de version de l'application.

## Sessions

| Lettre | Mandat | État |
|---|---|---|
| A | Étape A : protéger et désengorger (A1, A1b, A2, A2d) | Close le 2026-12-01 |
| B | Automatisation du circuit (AUTO-1, AUTO-2), puis A3 (invitations depuis l'admin) | Ouverte. AUTO-1, AUTO-2 et REPRISE terminées, USERS-KEY en cours |

## Tâche en cours et suivante

- Fait : A1 en production depuis le 2026-12-01 à 14 h 36 (commit 3aa92c1). Contrôlé : LEON redémarré, premier calcul terminé seul (2.8T affichés), charge du NAS revenue de 108 à environ 2. Version précédente pour retour arrière : f6f3802.
- Fait : A1b fusionnée le 2026-12-01 vers 15 h (pull request n° 1). Tests automatiques réparés, les changements de documentation et de tests ne redémarrent plus LEON (à observer à la prochaine fusion de ce type).
- Fait : A2 en production depuis le 2026-12-01 à 16 h 40 (commit de fusion d55c62e). Contrôlé de l'extérieur : dix services refusent un inconnu, le test de santé et la page de connexion répondent. Essai de lecture par Lionel réussi (catalogue, lecture, avance rapide, pistes audio et sous-titres). Essai sur télé Samsung à confirmer.
- Fait : AUTO-1 en production depuis le 2026-12-01 à 17 h 10 (commit 7ed8603), et réglage `WATCHTOWER_LIFECYCLE_HOOKS=true` appliqué sur le NAS à 17 h 13 (sauvegarde : `/volume1/docker/leon/docker-compose.yml.sauvegarde-20261201`). Vérifié : réglage actif dans watchtower, étiquette présente sur le conteneur leon.
- Fait : AUTO-2 en service depuis le 2026-12-01 (pull request n° 4, commit de fusion 237d5a5, version en production 237d5a5 ; version précédente pour retour arrière : 7ed8603). Après chaque déploiement, le workflow « Post-deploy check » attend la nouvelle version puis contrôle la production (`scripts/smoke-test.mjs`) ; lancement manuel possible depuis l'onglet Actions de GitHub. Premier passage réussi. Observé à cette occasion : la mise à jour a été reportée environ 20 minutes pendant une lecture, puis faite 4 minutes après la fin (AUTO-1 vérifiée en conditions réelles).
- Suivantes, dans l'ordre : CONTINUER (rangée « Continuer le visionnage » : un clic reprend la lecture, un bouton i ouvre la fiche), A3 (invitations depuis l'admin, mot de passe oublié), puis étapes B à F.

## Points en suspens (décisions de Lionel)

1. Créneau de mise en ligne qui dérange le moins les utilisateurs (Québec et France).
2. Plusieurs qualités par film : à trancher après l'étape C, avec des chiffres de stockage (disque plein à 83 %).
3. Accord de principe sur le ménage du code (éléments jamais utilisés listés à l'audit).
4. Admin en 4 entrées : direction à valider avant maquette.

5. Fait le 2026-12-01 : inscription publique fermée dans Supabase (confirmé par Lionel), « Toujours utiliser HTTPS » activé dans Cloudflare (vérifié).
6. `test@test.com` figure encore dans la liste des administrateurs du fichier `.env` du NAS : à retirer lors d'une prochaine intervention sur le NAS (le compte n'existe plus et l'inscription est fermée, donc sans risque immédiat).

## Constats de l'admin vue en production (2026-12-01)

- Chiffres contradictoires : tableau de bord « 19 % transcodés », écran transcodage « 100 / 100 films » et « Transcodés (0) » sur la même page, alors que 528 dossiers existent. Stockage « 1747,4 GB » contre 2,8 To transcodés et 5,8 To utilisés. Durée totale « 16 h » pour 522 films.
- Tableau de bord : les titres des quatre actions rapides sont noirs sur fond sombre, donc illisibles. « 1 spectateur actif » alors que l'écran Activité indique 0.
- Statistiques répète le tableau de bord. Scanner est une section entière pour des actions que la page dit elle-même rarement utiles. Bibliothèque n'affiche rien tant qu'on ne cherche pas. Affiches met plusieurs secondes à charger pour dire qu'il n'y a rien à valider.
- 8 utilisateurs, 522 films, 42 séries. Le site répond aussi en http simple (voir point en suspens si confirmé).

## Défaut prioritaire : la reprise de lecture (trouvé le 2026-12-01)

- La table `playback_positions` porte une contrainte d'unicité sur (média, type) : une seule position par titre, tous utilisateurs confondus. Le premier à lancer un titre a sa position enregistrée, les suivants jamais, sans aucune erreur. Vérifié : 106 lignes pour 106 titres, aucun titre avec deux lignes, dernière écriture d'un vrai utilisateur le 29 octobre (films) et le 25 août (épisodes), rien pour la lecture de Lionel du 2026-12-01.
- Les règles d'accès de cette table sont ouvertes à tous (lecture, écriture, suppression publiques).
- La route d'enregistrement fait confiance à l'identifiant d'utilisateur envoyé par le navigateur au lieu d'utiliser celui de la connexion.
- Fait le 2026-12-01 à 18 h 13, par l'orchestration avec l'accord de Lionel : contrainte `playback_positions_media_id_media_type_key` retirée en production (migration Supabase `drop_playback_positions_media_id_media_type_unique`). L'unicité par (média, utilisateur) reste assurée par l'index `idx_playback_positions_media_user`. Les 106 lignes sont intactes. À confirmer par un essai de lecture de Lionel.
- Fait (tâche REPRISE) : code fusionné le 2026-12-01 (pull request n° 6, commit de fusion de5cef8). Les routes de position et de liste « en cours » prennent l'utilisateur de la connexion et passent par la clé de service. Migration `20261201_drop_playback_positions_media_type_unique.sql` déjà appliquée en production. Migration `20261202_playback_positions_owner_only_rls.sql` EN ATTENTE : à appliquer par l'orchestration après la tâche USERS-KEY.
- En cours (tâche USERS-KEY, session B) : passer la route d'administration `/api/users` sur la clé de service pour ses accès aux positions et à l'historique. Branche `fix/users-route-service-client`. C'était le dernier accès aux positions par la clé anonyme ; une fois fusionnée et déployée, la migration des règles d'accès peut être appliquée.
- Lignes sans utilisateur déjà en base (anciens tests, anciennes lectures) : non supprimées, elles deviennent simplement invisibles.

## Défauts connus, hors périmètre de A2 (à planifier)

- Deux appels internes échouent en silence depuis avant l'audit : la vérification de cohérence qui relance le scan des séries, et l'ajout automatique au transcodage après un import manuel.
- Un utilisateur connecté peut demander la liste « en cours » d'un autre utilisateur (confidentialité entre proches). À corriger avec A3.
- Si un appareil ne renouvelle pas sa connexion (cas possible sur télé Samsung), le catalogue refusera de s'afficher jusqu'au rechargement de la page. Le lecteur, lui, continue grâce à la marge de 4 heures. À traiter à l'étape B : rediriger proprement vers la connexion.
- Contrôle de sécurité Supabase (2026-12-01) : aucune alerte grave. À durcir : la fonction `record_watch_completion` peut être appelée sans connexion, la protection contre les mots de passe compromis est désactivée, sept fonctions sans chemin de recherche fixé.
- Pour lancer les tests d'administration en local, préfixer la commande par `ADMIN_EMAILS=e2e-admin@leon.direct`.

## Copies de travail conservées

Aucune copie de travail. Toutes les branches locales fusionnées sont supprimées.

## Dossiers et accès nécessaires

- Code : `/Users/lionelvernay/Documents/Cursor/LEON` (dépôt GitHub `StudioPixelpoule/LEON`, branche `main`).
- NAS : `ssh pixel_admin@192.168.2.128` (réseau local), dossier `/volume1/docker/leon`. Mot de passe saisi par Lionel uniquement. Commandes : `/usr/local/bin/docker` et `/usr/local/bin/docker-compose`, avec sudo. Ne jamais utiliser `--remove-orphans` : le conteneur `cloudflared` (accès public) est hors du fichier compose et serait supprimé.
- Supabase : projet LEON accessible à l'orchestration par connecteur (lecture, SQL).
- Services : Supabase (comptes et métadonnées), GitHub Actions, Cloudflare Tunnel, Sentry.

## Constats d'audit utiles pour la suite

- Puce graphique du NAS : décodage HEVC 8 et 10 bits pris en charge, encodage H.264 seulement. Le code décode encore le HEVC par le processeur.
- Un film transcodé = environ 10 000 petits fichiers (morceaux de 2 secondes). 528 dossiers transcodés.
- Une seule qualité par film, à la résolution d'origine, sans conversion HDR, débit non plafonné.
- NAS (interface Synology, 2026-12-01) : les deux disques sont sains, RAID SHR avec tolérance à la panne d'un disque. L'avertissement affiché vient seulement du manque de place (5,8 To utilisés sur 7, dont 2,8 To de films transcodés). Aucune vérification planifiée des disques ni des données, dernière vérification des données le 27 février 2026. NAS allumé depuis 284 jours sans redémarrage.
- Admin : 10 sections, une feuille de style de 3 076 lignes, compteur « Transcodés » probablement faux.

## Prompt d'ouverture pour la prochaine conversation d'orchestration

> Je reprends le projet LEON (plateforme de streaming personnelle, en production). Charge la méthode de passation Pixel Poule. Demande l'accès au dossier `/Users/lionelvernay/Documents/Cursor/LEON`, lis `PASSATION.md` puis `DECISIONS.md`, résume l'état en cinq lignes et nomme la prochaine tâche. Attention : c'est en production, toute fusion sur `main` est en ligne en 5 minutes.

Décisions : voir `DECISIONS.md`.
