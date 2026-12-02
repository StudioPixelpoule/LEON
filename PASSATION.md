# PASSATION : LEON

Mise à jour : 2026-12-01, 22 h 15 (fin de la première conversation d'orchestration)

## État du projet

- LEON est en production sur leon.direct (NAS Synology DS718+, Docker, Cloudflare Tunnel) : 5 utilisateurs, 2 comptes de test, 522 films, 42 séries. Version en service : `249b6ec`.
- Journée du 2026-12-01 : audit complet, puis corrections en production. Le NAS n'est plus saturé par l'admin (charge de 108 revenue sous 2), tous les services exigent une connexion, l'inscription publique est fermée, le site force le chiffrement, la reprise de lecture est réparée et strictement personnelle.
- Le circuit de livraison est automatisé : tests sur chaque pull request, mise à jour de LEON seulement quand personne ne regarde, contrôle automatique de la production après chaque mise en ligne.
- En cours : tâche CONTINUER (session C), code poussé sur une branche, pas encore relu ni fusionné.
- Reste à faire, dans l'ordre : CONTINUER, INVITATIONS, puis LECTURE, TRANSCODAGE, MÉNAGE, ADMIN, FRONT.

## À faire en premier dans la prochaine conversation

1. `PASSATION.md` et `DECISIONS.md` portent des modifications non enregistrées, écrites par l'orchestration sur la branche `feat/continue-watching-direct-resume`. Avant toute fusion et tout changement de branche, demander à la session C de les enregistrer et de les pousser sur sa branche telles quelles (commit `docs: update handover`). Sinon Git bloquera le retour sur `main`.
2. Recevoir le rapport de la session C sur CONTINUER, relire le code (changement sensible : lecture), puis faire fusionner par Lionel. Essai de Lionel ensuite : un clic sur une jaquette de « Continuer le visionnage » reprend la lecture au bon endroit, le bouton « i » ouvre la fiche, sur ordinateur et sur télé.

## Règles de production

- Une tâche à la fois, sur une branche à part, livrée par pull request. Les tests de bout en bout tournent sur chaque pull request.
- Fusion : par défaut la session fusionne elle-même quand lint, types, tests unitaires et tests de bout en bout sont verts, puis remet `main` à jour. Pour les changements sensibles (connexion, données des utilisateurs, lecture), le prompt le précise : la session ne fusionne pas, l'orchestration relit, Lionel clique.
- Après une fusion qui touche l'application : GitHub construit l'image (environ 4 minutes), Watchtower met LEON à jour au sondage suivant (toutes les 5 minutes) sauf si quelqu'un regarde (lecture dans les 3 dernières minutes), auquel cas il attend. Le workflow « Post-deploy check » attend la nouvelle version (45 minutes au plus) puis contrôle la production. Un échec envoie un courriel GitHub.
- Les changements qui ne touchent que la documentation, les tests ou les workflows de test ne redémarrent pas LEON.
- Retour arrière : bouton Revert de la pull request fusionnée sur GitHub. Version en service lisible sur `https://leon.direct/api/health` (champ `version`).
- Chaque tâche commence par : enregistrer sur la branche courante les fichiers de suivi en attente, puis `git checkout main`, `git pull`, création de la branche. L'orchestration ne modifie plus les fichiers de suivi pendant qu'une session travaille : elle fait écrire les mises à jour par la session, dans le préambule du prompt.
- L'orchestration ne lance aucune commande Git d'écriture depuis la liaison (elle laisse des verrous). Elle lit seulement.
- Base Supabase : toute écriture de l'orchestration en production demande l'accord explicite de Lionel, à chaque fois. Les migrations sont aussi versées dans `supabase/migrations`.
- NAS : aucune suppression sans liste validée par Lionel. Aucun film existant retranscodé. Ne jamais utiliser `--remove-orphans` (le conteneur `cloudflared`, qui donne l'accès public, serait supprimé).

## Plan

Les étapes portent désormais des noms, pour ne pas les confondre avec les lettres des sessions.

| Tâche ou étape | Contenu | État |
|---|---|---|
| Étape A (A1, A1b, A2, A2d) | Calcul de taille, tests réparés, connexion obligatoire, comptes de test | Faite |
| AUTO-1, AUTO-2 | Mise à jour quand personne ne regarde, contrôle après mise en ligne | Faites |
| REPRISE, USERS-KEY | Position de lecture par personne, accès public fermé | Faites |
| CONTINUER | Un clic sur la jaquette reprend la lecture, bouton « i » pour la fiche | En cours, session C |
| INVITATIONS (ex A3) | Inviter par courriel depuis l'admin, page « Choisissez votre mot de passe », « Mot de passe oublié », retrait du lien « Créer un compte » | À faire |
| LECTURE (ex étape B) | Servir les morceaux sans vérifications ni journaux inutiles, réglages du lecteur pour des fichiers déjà prêts, redirection propre vers la connexion quand elle a expiré | À faire |
| TRANSCODAGE (ex étape C) | Décodage HEVC par la puce graphique avec repli, pause quand quelqu'un regarde, plafond 1080p et débit maîtrisé, conversion HDR à valider, morceaux de 6 secondes pour les nouveaux films | À faire |
| MÉNAGE (ex étape D) | Code jamais utilisé, restes de pCloud et du temps réel, puis inventaire du NAS en lecture seule (dossiers transcodés orphelins ou incomplets), vérification planifiée des disques | À faire |
| ADMIN (ex étape E) | Refonte en 4 entrées (Tableau de bord, Médiathèque, Transcodage, Personnes), un seul chiffre par sujet, identité Pixel Poule (charger `brand-pixel-poule` avant toute maquette), masquer les comptes `e2e-*` | À faire |
| FRONT (ex étape F) | Identité Pixel Poule sur les pages vues par les utilisateurs | À faire |
| Plus tard | Mise à jour et redémarrage du NAS (allumé depuis 284 jours), montée de version de Next.js et des actions GitHub (fin annoncée de Node 20) | À planifier |

## Sessions

| Lettre | Mandat | État |
|---|---|---|
| A | Étape A (A1, A1b, A2, A2d) | Close le 2026-12-01 |
| B | AUTO-1, AUTO-2, REPRISE, USERS-KEY | Close le 2026-12-01 |
| C | CONTINUER | Ouverte. Code poussé sur `feat/continue-watching-direct-resume` (commit `3f22c70`), rapport attendu. Ne fusionne pas. |

## Points en suspens (décisions de Lionel)

1. Admin en 4 entrées : direction proposée, pas encore validée explicitement. À valider avant la maquette.
2. Ménage du code : accord de principe pas encore donné explicitement.
3. Plusieurs qualités par film : à trancher après TRANSCODAGE, avec des chiffres. Demande des disques plus grands (volume plein à 83 %, 1,2 To libres, dont 2,8 To de films transcodés).
4. Marge de lecture de 4 heures après retrait d'un accès : retenue par défaut, Lionel n'a pas objecté.
5. Essai sur télé Samsung depuis la connexion obligatoire : à confirmer.
6. `test@test.com` figure encore dans la liste des administrateurs du fichier `.env` du NAS (le compte n'existe plus, l'inscription est fermée, donc sans risque immédiat). À retirer lors d'une intervention sur le NAS.
7. Vérification planifiée des disques et des données du NAS : proposée une fois par trimestre, la nuit. Dernière vérification des données le 27 février 2026.

## Travailler avec Lionel sur ce projet

- Il avance vite et met en ligne tout de suite quand il le peut. Il répond souvent d'un mot (« oui », « fusionné ») ou par une capture d'écran.
- Il veut que le maximum se fasse tout seul, et un moyen simple et sûr dans l'admin de LEON plutôt que dans les tableaux de bord des fournisseurs.
- Il colle les prompts dans la session Claude Code et rapporte les rapports. Il lui arrive de coller deux fois le même prompt : la session le signale, rien à refaire.

## Constats de l'admin vue en production (2026-12-01)

- Chiffres contradictoires : tableau de bord « 19 % transcodés », écran transcodage « 100 / 100 films » et « Transcodés (0) » sur la même page, alors que 528 dossiers existent. Stockage « 1747,4 GB » contre 2,8 To transcodés et 5,8 To utilisés. Durée totale « 16 h » pour 522 films. « 1 spectateur actif » quand l'écran Activité indique 0.
- Tableau de bord : les titres des quatre actions rapides sont noirs sur fond sombre, illisibles. Dans Statistiques, les affiches récentes ont des tailles différentes.
- Statistiques répète le tableau de bord. Scanner est une section entière pour des actions que la page dit elle-même rarement utiles. Bibliothèque n'affiche rien tant qu'on ne cherche pas. Affiches met plusieurs secondes à charger pour dire qu'il n'y a rien à valider. Activité et Utilisateurs montrent les mêmes personnes sous deux angles.
- Code de l'admin : déjà découpé en composants et crochets. Une seule feuille de style de 3 076 lignes, 61 classes définies plusieurs fois, 18 jamais utilisées, 87 couleurs, 277 styles en ligne.

## Défauts connus à planifier

- Deux appels internes échouent en silence depuis avant l'audit : la vérification de cohérence qui relance le scan des séries, et l'ajout automatique au transcodage après un import manuel (ils partent sans connexion vers des routes d'administration).
- Si un appareil ne renouvelle pas sa connexion, le catalogue refuse de s'afficher jusqu'au rechargement de la page. Le lecteur continue grâce à la marge de 4 heures. À traiter dans LECTURE.
- Base Supabase : la fonction `record_watch_completion` peut être appelée sans connexion, la protection contre les mots de passe compromis est désactivée, sept fonctions sans chemin de recherche fixé, règles de `watch_history` à revoir (lecture des lignes sans utilisateur). Trois lignes de positions sans utilisateur, laissées par d'anciens tests, sont invisibles et peuvent être supprimées avec l'accord de Lionel.
- Tests de bout en bout : deux à trois tests ont parfois besoin d'un second essai (favoris, page des séries). Les projets Playwright « user » et « player » ne tournent pas sur GitHub, faute d'accès aux films.
- Le contrôle après mise en ligne ne teste que les trois films les plus récents.
- Réglages hérités sur le NAS : 2 Go de mémoire réservés à un cache disparu, plafonds de mémoire surdimensionnés.
- Pour lancer les tests d'administration en local : préfixer la commande par `ADMIN_EMAILS=e2e-admin@leon.direct`.

## Constats d'audit utiles pour la suite

- Lecture exclusivement pré-transcodée. Un film = environ 10 000 petits fichiers (morceaux de 2 secondes), 528 dossiers transcodés, donc plusieurs millions de fichiers sur disques durs.
- Une seule qualité par film, à la résolution d'origine, sans conversion HDR, débit non plafonné (le plafond est probablement ignoré dans le mode de qualité constante de l'encodeur).
- Puce graphique du NAS (Celeron J3455, pilote iHD 23.1.1, FFmpeg 5.1.9) : décodage HEVC 8 et 10 bits pris en charge, encodage H.264 seulement. Le code décode encore le HEVC par le processeur, un essai de décodage matériel a été annulé en août 2026.
- NAS : deux disques sains de 7,3 To, RAID SHR avec tolérance à la panne d'un disque, Btrfs. L'avertissement affiché vient seulement du manque de place.
- Dette : 920 lignes de journal dans le code, 47 types flous, Next.js 14.

## Copies de travail conservées

Aucune copie de travail. Branche `feat/continue-watching-direct-resume` conservée (session C, non fusionnée). Des branches déjà fusionnées subsistent sur GitHub (`ci/fix-e2e-runner`, `ci/post-deploy-check`, `feat/update-when-idle`, `fix/api-auth`, `fix/playback-positions-per-user`, `fix/users-route-service-client`) : à supprimer dans MÉNAGE.

## Dossiers et accès nécessaires

- Code : `/Users/lionelvernay/Documents/Cursor/LEON` (dépôt GitHub `StudioPixelpoule/LEON`, branche `main`). L'orchestration n'a pas d'accès direct à GitHub : les sessions Claude Code l'ont (commande `gh`).
- Supabase : projet LEON, identifiant `vjgflvphprmuxsfwmhyo`, accessible à l'orchestration par connecteur (lecture, SQL, migrations). Le connecteur donne aussi accès aux autres projets de Lionel : n'y pas toucher.
- Production : `https://leon.direct/api/health` (public : état, version, lecture en cours ou non). Toutes les autres routes exigent une connexion.
- NAS : `ssh pixel_admin@192.168.2.128` (réseau local), dossier `/volume1/docker/leon`, fichier `docker-compose.yml` (sauvegarde du 2026-12-01 à côté). Commandes : `/usr/local/bin/docker` et `/usr/local/bin/docker-compose`, avec sudo. Mot de passe saisi par Lionel uniquement : l'orchestration lui donne la commande, il colle le résultat. Pas d'accès administrateur pour l'orchestration (déconseillé et écarté).
- Navigateur intégré de l'app Claude : Lionel peut s'y connecter à l'admin de LEON (lecture libre) et à l'interface Synology `http://192.168.2.128:5000` (une approbation par action, donc lui faire ouvrir l'écran voulu puis le lire une fois).
- Comptes de test : `e2e-user@leon.direct` et `e2e-admin@leon.direct`. Mots de passe dans les secrets GitHub et dans `.env.test` local, jamais affichés.
- Autres services : GitHub Actions, Cloudflare (tunnel et réglages SSL), Sentry.

## Prompt d'ouverture pour la prochaine conversation d'orchestration

```text
Je reprends le projet LEON, ma plateforme de streaming personnelle, qui est EN PRODUCTION. Charge la méthode de passation Pixel Poule (compétence methode-passation).

Demande l'accès au dossier /Users/lionelvernay/Documents/Cursor/LEON, puis lis PASSATION.md en entier et DECISIONS.md.

État : audit et corrections faits le 2026-12-01 (NAS désengorgé, connexion obligatoire partout, inscription fermée, chiffrement forcé, reprise de lecture réparée et personnelle, circuit de livraison automatisé). Version en service : 249b6ec, à vérifier sur https://leon.direct/api/health.

Tâche en cours : CONTINUER, confiée à la session C de Claude Code. Son code est poussé sur la branche feat/continue-watching-direct-resume, son rapport n'a pas encore été analysé, et la pull request n'est pas fusionnée (changement sensible : je fusionne moi-même après ta relecture).

À faire en premier, dans cet ordre :
1. PASSATION.md et DECISIONS.md portent des modifications non enregistrées sur la branche de la session C. Donne-moi le court message à coller dans la session C pour qu'elle les enregistre et les pousse, avant toute fusion.
2. Je te collerai ensuite le rapport de la session C : relis le code, dis-moi si je peux fusionner, puis guide mon essai.

Prochaine tâche après CONTINUER : INVITATIONS (inviter un utilisateur par courriel depuis l'admin de LEON).

Rappels : tu as accès à Supabase par connecteur (projet LEON seulement, toute écriture demande mon accord), pas à GitHub ni au NAS. Ne modifie pas les fichiers de suivi pendant qu'une session travaille, fais-les mettre à jour par la session. Résume l'état en cinq lignes, puis attends mon accord.
```

Décisions : voir `DECISIONS.md`.
