# PASSATION : LEON

Mise à jour : 2026-12-01

## État du projet

- LEON est en production sur leon.direct (NAS Synology DS718+, Docker, Cloudflare Tunnel), environ 10 utilisateurs.
- La lecture ne sert que des fichiers préparés d'avance (pré-transcodage). Le transcodage en temps réel n'existe plus.
- Audit du 2026-12-01 : le NAS était saturé (charge 108 pour 4 cœurs) par un calcul de taille de dossier relancé en boucle dès que l'admin est ouverte. Corrigé et en production (tâche A1).
- 21 services internes répondent sans connexion, dont la liste des films et la lecture des vidéos. Pas encore corrigé.

## Règles de production

- Tout ce qui arrive sur la branche `main` de GitHub est en production en 5 minutes environ (GitHub Actions puis Watchtower). Les sessions travaillent sur une branche à part et ne fusionnent jamais elles-mêmes.
- Mise en ligne aux heures creuses, après avoir vérifié que personne ne regarde.
- Noter la version en service avant chaque mise en ligne (badge de version du tableau de bord admin) pour pouvoir revenir en arrière.
- Aucune suppression sur le NAS sans liste validée par Lionel. Aucun film existant retranscodé.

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
| A | Étape A : protéger et désengorger | Ouverte. A1 et A1b en production. A2 relue et acceptée sous réserve d'un complément (journaux), pull request n° 2 |

## Tâche en cours et suivante

- Fait : A1 en production depuis le 2026-12-01 à 14 h 36 (commit 3aa92c1). Contrôlé : LEON redémarré, premier calcul terminé seul (2.8T affichés), charge du NAS revenue de 108 à environ 2. Version précédente pour retour arrière : f6f3802.
- Fait : A1b fusionnée le 2026-12-01 vers 15 h (pull request n° 1). Tests automatiques réparés, les changements de documentation et de tests ne redémarrent plus LEON (à observer à la prochaine fusion de ce type).
- En cours : A2, pull request n° 2 (branche `fix/api-auth`), code relu et accepté, journaux de débogage retirés. Bloquée par les tests de bout en bout : le compte `test@test.com` a été supprimé de Supabase par Lionel le 2026-12-01 (c'était un administrateur sur la production). Tâche A2d confiée à la session A : créer deux comptes de test dédiés et mettre à jour les secrets GitHub. Ensuite : fusion de A2, puis essai de lecture sur ordinateur, téléphone et télé.
- Suivante : automatisation du circuit (fusion automatique quand les tests sont verts, mise à jour de LEON la nuit seulement, contrôle automatique après chaque mise en ligne, dossier remis à jour par la session), puis A3 (invitations depuis l'admin), puis étape B.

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

## Défauts connus, hors périmètre de A2 (à planifier)

- Deux appels internes échouent en silence depuis avant l'audit : la vérification de cohérence qui relance le scan des séries, et l'ajout automatique au transcodage après un import manuel.
- Un utilisateur connecté peut demander la liste « en cours » d'un autre utilisateur (confidentialité entre proches). À corriger avec A3.
- Si un appareil ne renouvelle pas sa connexion (cas possible sur télé Samsung), le catalogue refusera de s'afficher jusqu'au rechargement de la page. Le lecteur, lui, continue grâce à la marge de 4 heures. À traiter à l'étape B : rediriger proprement vers la connexion.
- Les trois tests « refus pour un non-administrateur » sont ignorés tant que le compte de test est administrateur.

## Copies de travail conservées

Aucune copie de travail. Branche `fix/api-auth` conservée jusqu'à la fusion de la pull request n° 2.

## Dossiers et accès nécessaires

- Code : `/Users/lionelvernay/Documents/Cursor/LEON` (dépôt GitHub `StudioPixelpoule/LEON`, branche `main`).
- NAS : `ssh pixel_admin@192.168.2.128` (réseau local), dossier `/volume1/docker/leon`. Mot de passe saisi par Lionel uniquement.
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
