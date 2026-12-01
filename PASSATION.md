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
- Étape B : alléger la lecture (service des morceaux, réglages du lecteur).
- Étape C : transcodage (HEVC par la puce graphique, pause quand quelqu'un regarde, plafond 1080p, morceaux de 6 secondes pour les nouveaux films, mises à jour de nuit).
- Étape D : ménage du code, puis inventaire du NAS en lecture seule.
- Étape E : refonte de l'admin (4 entrées : Tableau de bord, Médiathèque, Transcodage, Personnes), à l'identité Pixel Poule (compétence `brand-pixel-poule` à charger avant toute maquette).
- Étape F : mise à l'identité Pixel Poule du front (pages vues par les utilisateurs), après l'admin.
- Plus tard : mise à jour et redémarrage du NAS, montée de version de l'application.

## Sessions

| Lettre | Mandat | État |
|---|---|---|
| A | Étape A : protéger et désengorger | Ouverte. A1 et A1b en production. A2 confiée |

## Tâche en cours et suivante

- Fait : A1 en production depuis le 2026-12-01 à 14 h 36 (commit 3aa92c1). Contrôlé : LEON redémarré, premier calcul terminé seul (2.8T affichés), charge du NAS revenue de 108 à environ 2. Version précédente pour retour arrière : f6f3802.
- Fait : A1b fusionnée le 2026-12-01 vers 15 h (pull request n° 1). Tests automatiques réparés, les changements de documentation et de tests ne redémarrent plus LEON (à observer à la prochaine fusion de ce type).
- En cours : A2, connexion obligatoire sur les 20 services ouverts (le test de santé reste public), avec vérification gardée en mémoire pour ne pas ralentir la lecture. Branche `fix/api-auth`, livrée par pull request.
- Suivante : mise en ligne de A2 aux heures creuses, avec essai immédiat sur ordinateur, téléphone et télé, puis étape B.

## Points en suspens (décisions de Lionel)

1. Créneau de mise en ligne qui dérange le moins les utilisateurs (Québec et France).
2. Plusieurs qualités par film : à trancher après l'étape C, avec des chiffres de stockage (disque plein à 83 %).
3. Accord de principe sur le ménage du code (éléments jamais utilisés listés à l'audit).
4. Admin en 4 entrées : direction à valider avant maquette.

## Copies de travail conservées

Aucune copie de travail. Branches locales à supprimer une fois fusionnées : `fix/disk-usage-single-flight` (fusionnée), `ci/fix-e2e-runner` (après fusion de la pull request n° 1).

## Dossiers et accès nécessaires

- Code : `/Users/lionelvernay/Documents/Cursor/LEON` (dépôt GitHub `StudioPixelpoule/LEON`, branche `main`).
- NAS : `ssh pixel_admin@192.168.2.128` (réseau local), dossier `/volume1/docker/leon`. Mot de passe saisi par Lionel uniquement.
- Services : Supabase (comptes et métadonnées), GitHub Actions, Cloudflare Tunnel, Sentry.

## Constats d'audit utiles pour la suite

- Puce graphique du NAS : décodage HEVC 8 et 10 bits pris en charge, encodage H.264 seulement. Le code décode encore le HEVC par le processeur.
- Un film transcodé = environ 10 000 petits fichiers (morceaux de 2 secondes). 528 dossiers transcodés.
- Une seule qualité par film, à la résolution d'origine, sans conversion HDR, débit non plafonné.
- Admin : 10 sections, une feuille de style de 3 076 lignes, compteur « Transcodés » probablement faux.

## Prompt d'ouverture pour la prochaine conversation d'orchestration

> Je reprends le projet LEON (plateforme de streaming personnelle, en production). Charge la méthode de passation Pixel Poule. Demande l'accès au dossier `/Users/lionelvernay/Documents/Cursor/LEON`, lis `PASSATION.md` puis `DECISIONS.md`, résume l'état en cinq lignes et nomme la prochaine tâche. Attention : c'est en production, toute fusion sur `main` est en ligne en 5 minutes.

Décisions : voir `DECISIONS.md`.
