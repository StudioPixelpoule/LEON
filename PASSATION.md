# PASSATION : LEON

Mise à jour : 2026-12-03, 11 h 20 (quatrième conversation d'orchestration)

## État du projet

- LEON est en production sur leon.direct (NAS Synology DS718+, Docker, Cloudflare Tunnel) : 5 utilisateurs, 2 comptes de test, 522 films, 42 séries. Version en service : `90be077` (RÔLES, en ligne le 2026-12-03 vers 10 h 53). Un compte d'essai créé par Lionel pour tester l'invitation existe peut-être encore : il peut le supprimer dans Supabase.
- Journée du 2026-12-01 : audit complet, puis corrections en production. Le NAS n'est plus saturé par l'admin (charge de 108 revenue sous 2), tous les services exigent une connexion, l'inscription publique est fermée, le site force le chiffrement, la reprise de lecture est réparée et strictement personnelle.
- Le circuit de livraison est automatisé : tests sur chaque pull request, mise à jour de LEON seulement quand personne ne regarde, contrôle automatique de la production après chaque mise en ligne.
- CONTINUER est faite et fusionnée (pull request n° 8), essayée par Lionel sur ordinateur : un clic sur une jaquette de « Continuer le visionnage » reprend la lecture, le bouton « i » ouvre la fiche.
- TESTS-RAPIDES est faite et fusionnée (pull request n° 9) : les tests de bout en bout passent en 3 min 30 environ sur GitHub.
- INVITATIONS-0 est faite : les courriels de connexion de LEON partent par Resend, au nom de LEON.
- INVITATIONS-1 est faite et fusionnée (pull request n° 10) : page « Choisissez votre mot de passe », « Mot de passe oublié », retrait de « Créer un compte ». Parcours complet essayé par Lionel avec son compte le 2026-12-02 : demande, courriel français reçu en boîte de réception, nouveau mot de passe, arrivée sur les films, lien refusé au second usage. Le modèle « Reset password » est installé dans Supabase.
- INVITATIONS-2 est faite et fusionnée (pull request n° 11) : dans l'écran Utilisateurs de l'admin, « Inviter une personne », mention « Invitation envoyée le… », « Renvoyer l'invitation ». Parcours réel essayé par Lionel le 2026-12-02 avec une de ses adresses : tout fonctionne. Le modèle « Invite user » est installé dans Supabase. Le chantier INVITATIONS est terminé.
- LECTURE est cadrée et découpée en quatre tâches (LECTURE-1 à LECTURE-4), découpage accepté par Lionel le 2026-12-02. LECTURE-1 est faite : fusionnée (pull request n° 12), en ligne (version `478bb1e`), essayée par Lionel le 2026-12-02 (film jamais ouvert, épisode, grand saut en avant, changement de piste audio : tout fonctionne), y compris un film à nom accentué. « Kiki la petite sorcière » ne démarre pas, pour une raison ancienne et sans rapport, qui touche probablement 34 films (voir « Défauts connus », ACCENTS).
- FIN-DE-LECTURE est faite : un film ou un épisode regardé jusqu'au générique est déclaré terminé, repart du début et sort de « Continuer le visionnage ». Fusionnée (pull request n° 13), en ligne (version `14984ff`), essayée par Lionel le 2026-12-02 (fin de film et reprise au milieu : les deux fonctionnent). Les positions figées entre 94 % et 95 % ont été supprimées de la base avec son accord : 57 films, puis 24 épisodes.
- ACCENTS est faite : les films et épisodes dont le nom de fichier a ses accents écrits en deux caractères sont de nouveau lisibles. Fusionnée (pull request n° 14), en ligne (version `f3322cc`), essayée par Lionel le 2026-12-02 sur le NAS (« Kiki la petite sorcière » avec durée, piste audio et sous-titres, « Boogie Nights », « Alien, le huitième passager », et « Un poisson nommé Wanda » toujours lisible).
- LECTURE-2 est faite : le lecteur s'arrête vite avec un message clair sur un morceau absent, patiente sur une coupure passagère, et « Réessayer » reprend à la position d'arrêt. Fusionnée (pull request n° 15), en ligne (version `4ff135e`), essayée par Lionel le 2026-12-02 : « essayé, tout fonctionne » (essais demandés : ordinateur, coupure du Wi-Fi dix secondes, télé Samsung ; il n'a pas détaillé lesquels, à lui redemander pour la télé en cas de doute).
- LECTURE-2B est faite : la durée d'un film vient de sa liste de lecture, sans analyse du fichier d'origine, et repart de zéro à chaque changement de vidéo. Fusionnée (pull request n° 16), en ligne (version `4e3614d`), essayée par Lionel le 2026-12-02 (« tout est ok » : durée, épisodes enchaînés, reprise au milieu, fin de lecture).
- LECTURE-3A est faite : le renouvellement de la connexion par le serveur renvoie la connexion complète, et une route d'administration appelée sans connexion reçoit un refus net. Fusionnée (pull request n° 17), en ligne (version `7ca9b38`). Essai de Lionel : il a répondu « suivante » sans détailler ; l'orchestration l'a compris comme « connexion essayée, rien à signaler » et le lui a dit. À lui redemander en cas de doute (déconnexion puis reconnexion, films, séries, admin, télé toujours connectée).
- LECTURE-3B est faite : sur un refus du serveur pour connexion expirée, le navigateur renouvelle la connexion et refait la demande, sinon passe par la page de connexion et revient à la page quittée. Fusionnée avec son correctif de la déconnexion (pull requests n° 18 et 19), en ligne (version `9db36f3`), essayée par Lionel le 2026-12-02 (« tout est ok » : déconnexion, retour à la page demandée, navigation, télé). Reste à observer dans la durée : le catalogue ne doit plus rester vide sur un appareil laissé ouvert plus d'une heure.
- LECTURE-4 est faite : un épisode repris depuis « Continuer le visionnage » ouvre le lecteur tout de suite, et un message clair s'affiche si la série ne se charge pas. Fusionnée (pull request n° 20), en ligne (version `6b4cd04`), tests et contrôle de production verts, essayée par Lionel le 2026-12-02 (« c'est ok »).
- Défaut ancien corrigé, trouvé grâce à un échec intermittent des tests sur `main` : ouvrir un film pendant que la bande-annonce de l'en-tête se charge remplaçait toute la page par « Une erreur est survenue ». Correctif de la session N fusionné (pull request n° 21) et en ligne (version `01c8e90`). Le passage des tests sur `main` après cette fusion n'a pas été vu par l'orchestration : à faire confirmer par Lionel.
- LECTURE-5 est faite : la fiche d'une série propose de reprendre l'épisode en cours ou l'épisode qui suit le dernier épisode vu, et marque les épisodes vus. Fusionnée (pull request n° 22), en ligne (version `57122a4`), essayée par Lionel le 2026-12-02 (« tout est ok »).
- Le chantier LECTURE est terminé (LECTURE-1 à LECTURE-5, FIN-DE-LECTURE, ACCENTS, et deux défauts trouvés par les tests).
- Le chantier TRANSCODAGE est fait, sauf le HDR (découpage accepté par Lionel le 2026-12-02, réglages dans DECISIONS.md). Sont fusionnées et en ligne : TRANSCODAGE-1, la conversion se suspend quand quelqu'un regarde (pull request n° 23, version `909d87c`) ; PILOTE, pilote complet de la puce (n° 24, `303fef9`, contrôlé sur le NAS) ; TRANSCODAGE-4, films HEVC décodés par la puce avec repli sur le processeur (n° 25, `e2fc730`, image contrôlée sur le NAS) ; TRANSCODAGE-3, plafond 1080p par la puce et encodeur complet (n° 26, `606e41b`) ; TRANSCODAGE-2, morceaux de 6 secondes (n° 27, `5dbaec1`). Un premier film entier, « Les Ensorceleuses », a été converti et lu avec succès le 2026-12-03. Restent TRANSCODAGE-5 (HDR, sonde sur le NAS d'abord) et la petite tâche ÉTIQUETTE.
- Le chantier IMAGES (demandé par Lionel le 2026-12-03, passé avant le HDR) est en cours. IMAGES-1 est fusionnée (pull request n° 28) et en ligne (version `d7be90e`) : liste des films passée de 6,95 Mo à 1,06 Mo. IMAGES-2 (tailles des images) est fusionnée (pull request n° 29) et en ligne (version `ba1d1f5`, le 2026-12-03 vers 10 h 28), tests sur `main` et contrôle de production verts, essayée par Lionel le 2026-12-03 (« c'est ok »). RÔLES (rôle des acteurs limité à deux lignes) est fusionnée (pull request n° 30) et en ligne (version `90be077`), tests sur `main` et contrôle de production verts. Reste IMAGES-3, découpée en IMAGES-3A (session X) et IMAGES-3B.
- Reste à faire, dans l'ordre : IMAGES-3A (session X), IMAGES-3B, TRANSCODAGE-5 (HDR), ÉTIQUETTE et le bouton « nettoyer les incomplets », MÉNAGE, ADMIN, FRONT.

## À faire en premier dans la prochaine conversation

1. IMAGES-2 est terminée : fusionnée (pull request n° 29), en ligne (version `ba1d1f5`), tests sur `main` et contrôle de production verts, essayée par Lionel le 2026-12-03 (« c'est ok »). La session V est close. Lionel a relevé un défaut ancien sans lien avec IMAGES-2 : sous les photos de la distribution, le texte du rôle n'a aucune limite de longueur (voir « Défauts connus », RÔLES) ; Lionel a choisi le 2026-12-03 de le corriger tout de suite, avant IMAGES-3 : RÔLES livrée par la session W, relue, fusionnée (pull request n° 30) et en ligne le 2026-12-03 vers 10 h 53 (version `90be077`). Tests sur `main` et contrôle de production verts. Session W close. Coup d'œil de Lionel sur une fiche de film à sketches demandé, pas encore confirmé.
1 bis. IMAGES-3 est découpée en deux (DECISIONS.md) : IMAGES-3A, les listes du catalogue (films et séries) ne sont plus retéléchargées quand rien n'a changé, et la page des séries passe par la mémoire du serveur ; IMAGES-3B, images d'épisodes et affiche du lecteur sans détour par le NAS. Prompt IMAGES-3A remis à Lionel le 2026-12-03 (session X, branche `perf/catalog-etag`) : attendre son rapport, relire en lecture seule, Lionel fusionne (après avoir vérifié qu'aucune conversion ne tourne), puis il vérifie dans le navigateur que la liste revient en « 304 » au retour sur l'onglet.
2. Ensuite IMAGES-3, puis TRANSCODAGE-5 (HDR : sonder d'abord `tonemap_opencl` sur le NAS, sinon processeur à 0,45), puis ÉTIQUETTE et le bouton « nettoyer les incomplets » (voir « Défauts connus »), puis MÉNAGE, ADMIN, FRONT.
3. Le dossier local est sur la branche `fix/cast-role-clamp` (RÔLES, fusionnée, propre à la fin de la session W), avec `PASSATION.md` modifié par l'orchestration après le dernier commit de la session et non enregistré : le préambule de la prochaine tâche commence par `git stash`, `git checkout main`, `git pull`, `git stash pop`, création de la branche, puis commit `docs: update handover` des fichiers de suivi modifiés, tels quels.
4. Essais réels en attente, sans rien bloquer, au prochain film ajouté par Lionel (de préférence un 4K) : plafond 1080p (journal du conteneur `Source width: 3840px` et `scaled to 1920 wide`, et la ligne `Video path succeeded`), morceaux d'environ 6 secondes dans son dossier, lecture et sauts dans le film sur ordinateur, téléphone et télé (images de type B de l'encodeur complet). Premier film entier, « Les Ensorceleuses 1998 » (HEVC 1920 de large), converti et lu le 2026-12-03 : chemin par la puce sans repli, vitesse 4,1, pause « quelqu'un regarde » puis reprise, lecture jugée bonne par Lionel (appareils essayés à lui faire préciser).
5. Après chaque fusion, regarder le passage des tests sur `main`. Un échec « deux fois de suite » se diagnostique, même si le passage suivant est vert (voir DECISIONS.md).
6. À observer dans la durée, sans rien bloquer : le catalogue ne doit plus rester vide sur un appareil laissé ouvert plus d'une heure (LECTURE-3B), et la page « Une erreur est survenue » ne doit plus apparaître à l'ouverture d'un film.

## Tâche en cours

Chantier TRANSCODAGE. Il ne concerne que les films ajoutés à l'avenir : aucun film existant n'est retranscodé, et le lecteur lit l'ancien et le nouveau format. Lionel ajoute des films 1080p, mais aussi du 4K et du HDR, et la lecture saccade parfois quand une conversion tourne.

### TRANSCODAGE-1 (session P, pull request n° 23, fusionnée, en ligne, version `909d87c`)

- Livré : tant que quelqu'un regarde, FFmpeg est gelé, puis relâché quand plus personne ne regarde. Il reprend où il en était, dans le même processus. Aucune conversion ne démarre pendant qu'on regarde. Contrôle toutes les 2 secondes. L'admin affiche « En pause : quelqu'un regarde ». À l'arrêt, à l'annulation et à la pause manuelle, un processus gelé est relâché avant d'être arrêté.
- Défaut ancien corrigé au passage : une conversion interrompue volontairement était prise pour un échec et relançait aussitôt un FFmpeg de secours.
- Vérifié par la session avec un vrai FFmpeg dans un conteneur Debian : 35 contrôles, sortie complète et identique à une conversion jamais suspendue.
- Non vérifié : le gel avec l'encodeur de la puce graphique, sur le NAS. Contrôle par Lionel, le jour où un film est en cours de conversion : lancer un film, vérifier dans l'admin la mention « En pause : quelqu'un regarde », arrêter la lecture, vérifier que la conversion reprend environ trois minutes plus tard, puis que le film converti ce jour-là se lit jusqu'au bout.
- En cas de souci : bouton Revert de la pull request n° 23.

### Sondes du 2026-12-02 (commandes collées par Lionel sur le NAS, rien de modifié)

Faits établis :
- Conteneur : FFmpeg 5.1.9, pilote Intel iHD 23.1.1 en version libre (`intel-media-va-driver`, dépôts Debian limités à `main`). La puce déclare le décodage HEVC 8 et 10 bits, VP9, et l'encodage H.264 en mode basse consommation seulement. Elle ne déclare aucune fonction de traitement d'image : le redimensionnement et la conversion HDR par la puce (`scale_vaapi`, `tonemap_vaapi`) échouent.
- L'encodeur n'accepte que le réglage par niveau de qualité (« supported modes: CQP »). Le débit variable est refusé. Le plafond de débit inscrit dans le code est donc ignoré depuis toujours.
- Le décodage HEVC par la puce fonctionne sur un film 4K 8 bits (sortie identique à la méthode actuelle). Non essayé en 10 bits.
- Le redimensionnement et la conversion HDR par le processeur fonctionnent. Leur vitesse n'est pas mesurée.
- Débits au niveau de qualité 25, sur des extraits de 15 secondes (ordre de grandeur) : film 4K SDR converti en 4K, 22,9 Mbit/s (environ 20 Go pour 2 heures) ; le même ramené à 1920 de large, 5,6 Mbit/s (environ 5 Go) ; film 4K HDR en 4K, 7,4 Mbit/s ; le même à 1920, 2,8 Mbit/s ; à 1920 avec conversion des couleurs, 3,5 Mbit/s.
- Vitesse de la méthode actuelle sur du 4K (première sonde) : à peu près la vitesse réelle, 0,94 à 0,99.
- Parmi les 40 plus gros films : huit en 4K HDR (les deux Hobbit, Dune 2, Gladiator 2, Carlito's Way, Mickey 17, Alien, et Zootopia 2 qui est en AV1), un en 4K SDR (Riff Raff). Ils ont été convertis en 4K sans traitement du HDR.

Pièges rencontrés, à ne pas refaire :
- Sortie en `.mkv` sans `-sn` : FFmpeg continue de lire les sous-titres après la fin de l'extrait, la commande paraît bloquée et les vitesses affichées sont fausses. Toujours mettre `-map 0:v:0 -an -sn` et chronométrer avec l'horloge.
- Le conteneur n'a pas `pkill`. Pour arrêter un essai : parcourir `/proc` et `kill`.
- La mesure du débit par `ffprobe` sur une sortie `.mp4` était fausse : mesurer la taille du fichier.

Quatrième sonde (faite le 2026-12-02) : conteneur temporaire `debian:bookworm-slim` lancé à côté de LEON (`docker run --rm`, films en lecture seule, `/dev/dri` transmis), avec FFmpeg et le pilote complet `intel-media-va-driver-non-free` 23.1.1 (paquet gratuit, en partie non libre, dépôt Debian `non-free`). L'image Debian de base est restée sur le NAS (ne pas la supprimer sans l'accord de Lionel).
- Le pilote complet apporte le traitement d'image par la puce (VideoProc) et l'encodeur complet (EncSlice) : le redimensionnement par la puce et le débit variable fonctionnent.
- Vitesses sur des extraits de 15 secondes, chronométrées à la seconde près (ordre de grandeur, 1 = durée du film). Film 4K 8 bits : méthode actuelle 0,83 ; décodage par la puce, sortie 4K, 1,9 ; processeur + réduction à 1920, 0,79 ; tout par la puce + réduction à 1920, 3,75. Film 4K HDR 10 bits : méthode actuelle 0,83 ; processeur + 1920, 1,07 ; tout par la puce + 1920 (sans conversion des couleurs), 3,75 ; processeur + 1920 + conversion des couleurs, 0,45.
- Débits avec ce pilote, qualité 25 : 4K SDR en 4K 15,9 Mbit/s (environ 14 Go pour 2 heures), à 1920 par la puce 5,0 (environ 4,5 Go), en débit variable 5M plafonné à 8M : 5,1. 4K HDR en 4K 5,6, à 1920 : 2,0 à 2,1. Les débits diffèrent de la troisième sonde parce que l'encodeur n'est plus le même.
- La conversion des couleurs HDR par la puce (`tonemap_vaapi`) échoue en une seconde. Cause non lue (la sonde ne gardait que deux lignes du message). Probable : cette puce ne sait pas le faire, à confirmer avant TRANSCODAGE-5.
- Non mesuré : puce pour décoder et réduire, processeur pour les couleurs seulement (piste pour le HDR, sans doute autour de 0,7) ; films HEVC 1080p et films H.264 avec le pilote complet ; AV1 (Zootopia 2), que la puce ne décode pas.

Ce qui en découle (accepté par Lionel le 2026-12-02) :
- Tâche préalable PILOTE : installer le pilote complet dans la fabrication du conteneur, sans rien changer d'autre, et vérifier après la mise en ligne qu'une conversion ordinaire fonctionne toujours. Retour arrière : bouton Revert.
- Puis TRANSCODAGE-4 et 3 ensemble ou à la suite (décodage et réduction par la puce, repli sur le processeur), TRANSCODAGE-2, TRANSCODAGE-5.

### PILOTE (session Q, pull request n° 24, fusionnée, en ligne, version `303fef9`)

- Livré : l'image de production active le dépôt Debian `non-free` (la fabrication échoue si la ligne « Components: main » n'est pas trouvée) et installe `intel-media-va-driver-non-free` à la place de `intel-media-va-driver`. Les réglages de l'encodeur VAAPI sont exactement ceux validés à la cinquième sonde : `-c:v h264_vaapi -rc_mode CQP -global_quality 25 -async_depth 4 -compression_level 1 -profile:v main -level 4.1 -low_power 1` (`-maxrate` et `-bufsize` retirés). Rien d'autre ne change (décodage, filtres, test de détection, autres encodeurs). Un test unitaire fige ces réglages.
- Vérifié par la session avec Docker en `linux/amd64` (étape d'installation seule) : le paquet complet est installé, l'ancien absent, l'encodeur `h264_vaapi` connaît `-rc_mode` et `-low_power`. Non vérifié : l'encodage réel, la session n'a pas la puce.
- Contrôle fait par Lionel sur le NAS le 2026-12-02, dans le conteneur `leon` : paquet `intel-media-va-driver-non-free` 23.1.1 présent, traitement d'image par la puce déclaré, et deux essais de 15 secondes réussis avec les réglages exacts du code (film H.264 : 1,8 Mbit/s ; film HEVC décodé par le processeur : 1,7 Mbit/s), en qualité fixe et encodeur basse consommation comme attendu. En cas de souci ultérieur : bouton Revert de la pull request n° 24.

Cinquième sonde (faite le 2026-12-02, même conteneur temporaire, pilote complet, extraits de 15 secondes) :
- Film H.264 1080p (Sinners), réglages de LEON tels quels : ça fonctionne, mais FFmpeg choisit de lui-même le mode ICQ et l'encodeur complet (1,8 Mbit/s, vitesse environ 3,75). Avec `-rc_mode CQP` : encodeur complet, 1,2 Mbit/s, vitesse environ 5. Avec `-rc_mode CQP -low_power 1` (le mode et l'encodeur d'aujourd'hui) : 1,8 Mbit/s, vitesse environ 5.
- Film HEVC 1080p (One Battle After Another) : tels quels, ICQ, 1,7 Mbit/s, 3,75 ; qualité fixe et décodage par le processeur, 1,0 Mbit/s, 3 ; qualité fixe et décodage par la puce, 1,0 Mbit/s, 5.
- Film 4K HDR, tout par la puce, 1920, qualité fixe, sans conversion des couleurs : 2,1 Mbit/s, 3,75.
- Conversion HDR par la puce : échec confirmé (« Failed to configure output pad on tonemap_vaapi »). Cette puce ne le fait pas avec ce pilote.
- Formule mixte (puce pour décoder et réduire, processeur pour les couleurs) : 0,20, plus lente que le tout processeur (0,45). Abandonnée. Piste restante pour TRANSCODAGE-5 : `tonemap_opencl`, présent dans FFmpeg, à sonder le moment venu ; sinon le tout processeur à 0,45.
- La tâche PILOTE laisse les conversions ordinaires telles qu'elles sont aujourd'hui : elle inscrit `-rc_mode CQP -low_power 1` dans les réglages de l'encodeur et retire `-maxrate` et `-bufsize`, ignorés depuis toujours (DECISIONS.md). Le passage à l'encodeur complet (fichiers un tiers plus petits à qualité égale) se décide à TRANSCODAGE-3.

### TRANSCODAGE-4 (session R, pull request n° 25, fusionnée, en ligne, version `e2fc730`)

- Livré : pour un film HEVC, quand l'accélération est VAAPI, LEON tente d'abord une conversion en une passe (vidéo et audio) avec décodage par la puce (`-hwaccel vaapi -hwaccel_output_format vaapi`, filtre `scale_vaapi=format=nv12`, sans changement de taille). Si FFmpeg échoue et que la tâche n'a pas été interrompue volontairement, les fichiers partiels sont effacés et la conversion repart avec la méthode d'avant (décodage par le processeur), dans le même ordre qu'avant : une passe, puis repli séquentiel. Même règle pour un film sans piste audio. Une interruption volontaire ne déclenche jamais de repli.
- Les journaux disent le chemin tenté (`Video path (1/2): ...`), celui qui a réussi, et la raison du repli (fin de la sortie de FFmpeg, désormais gardée sur 2 000 caractères au lieu du seul dernier morceau).
- Rien ne change pour les autres codecs ni les autres accélérations : vérifié en comparant, sur 36 combinaisons, les commandes produites par l'ancien et le nouveau code (identiques).
- Vérifié par la session : tests unitaires (choix des chemins, déroulement du repli, interruption), et essai avec un vrai FFmpeg dans un conteneur Debian sans `/dev/dri` (film HEVC 10 bits) : le chemin par la puce échoue pour de bon, la raison s'affiche, le repli démarre ; une interruption pendant la première tentative n'en lance aucune autre. Non vérifié : la conversion réelle par la puce (la session n'a pas la puce), ni un repli qui réussit (sans `/dev/dri`, la méthode d'avant échoue aussi).
- Contrôle de l'image fait par Lionel sur le NAS le 2026-12-03 (conteneur `leon`, réglages exacts du code, extraits de 15 secondes, puce contre processeur) : HEVC 1080p 8 bits et 4K 8 bits, fichiers identiques à l'octet près (ressemblance 1,000) ; 4K 10 bits HDR, ressemblance 0,993 (la puce et le processeur n'arrondissent pas le 10 bits de la même façon). Durées : 4K, 8 secondes par la puce contre 17 par le processeur. En cas de souci ultérieur : bouton Revert de la pull request n° 25.

### TRANSCODAGE-3 (session S, pull request n° 26, fusionnée, en ligne, version `606e41b`)

- Livré : pour les nouvelles conversions, une source plus large que 1920 pixels (première piste vidéo, largeur lue par ffprobe) est ramenée à 1920 de large, hauteur proportionnelle et paire, par la puce, dans les trois chemins VAAPI (décodage HEVC par la puce, repli HEVC par le processeur, H.264 / AV1 / autres). Les filtres sont exactement ceux validés sur le NAS le 2026-12-03. Source de 1920 de large ou moins, ou largeur inconnue : commandes identiques à aujourd'hui. Chemin sans VAAPI (jamais utilisé en production) : même règle avec le filtre logiciel, non validé sur le NAS.
- Encodeur : `-low_power 0` (encodeur complet) au lieu de `-low_power 1`, rien d'autre ne change. Les films convertis contiennent désormais des images de type B.
- Inchangés : durée des morceaux, audio, sous-titres, ordre des tentatives et repli de TRANSCODAGE-4, suspension pendant la lecture, lecteur. La liste de lecture principale n'écrit aucune résolution (vérifié et figé par un test).
- Constat non corrigé, à trancher par l'orchestration : l'étiquette de qualité d'un film (`media.quality`, par exemple « 4K ») est déduite du nom ou de la taille du fichier d'origine à l'import, réécrite à chaque scan, et affichée dans la fiche du film (`MovieModal`) et sur le bouton de lecture de la page film. Un nouveau film 4K sera donc annoncé « 4K » alors qu'il est converti en 1080p. Aucun écran de l'admin ne l'affiche.
- Vérifié par la session : tests unitaires (filtres de chaque chemin pour 3840, 1921, 1920, 1280 et largeur inconnue, réglages de l'encodeur, commande complète d'un film HEVC 3840 avec une piste audio, repli processeur qui garde le plafond), lint et types. Non vérifié : la conversion réelle par la puce (la session n'a pas la puce).
- Essai réel après la mise en ligne par Lionel : ajouter un film (idéalement un 4K), vérifier dans les journaux du conteneur `Source width: 3840px` et `scaled to 1920 wide`, puis le regarder sur ses appareils (navigateur, téléphone, télé), à cause des images de type B. En cas de souci : bouton Revert de la pull request.

### TRANSCODAGE-2 (session T, pull request n° 27, fusionnée, en ligne, version `5dbaec1`)

- Livré : deux réglages distincts dans `lib/transcoding/types.ts`, `SEGMENT_DURATION_SECONDS = 6` (durée d'un morceau, vidéo et chaque piste audio) et `KEYFRAME_INTERVAL_SECONDS = 2` (image clé forcée). `-hls_time 6` ; `-g`, `-keyint_min` et `-force_key_frames` inchangés (`-g 48` à 24 images par seconde, `expr:gte(t,n_forced*2)`). Rien d'autre ne change. Les films existants restent en morceaux de 2 secondes et se lisent comme avant.
- Vérifié par la session : tests unitaires (constantes et multiple, commande complète, repli séquentiel), lint, types ; vrai FFmpeg 5.1.9 dans un conteneur Debian (encodeur logiciel) à 24, 23,976 et 25 images par seconde : morceaux de 6 secondes, TARGETDURATION 6, autant de morceaux vidéo qu'audio, chaque morceau vidéo commence par une image clé. Non vérifié : l'encodeur de la puce sur le NAS, la lecture sur les appareils.
- Risque connu, non corrigé (code de suppression non touché) : le nettoyage manuel « transcodages incomplets » de l'admin (`cleanup-incomplete`) supprime un dossier sans `.done` qui a moins de 10 morceaux vidéo. Avec 6 secondes, cela vise toute vidéo de moins d'une minute environ (avant : moins de 20 secondes), seulement si son `.done` manque. Une conversion normale écrit toujours `.done`. À corriger dans une petite tâche : compter la durée (somme des EXTINF) ou se fier à `#EXT-X-ENDLIST` plus la présence de tous les morceaux, au lieu d'un nombre de morceaux.
- Essai réel après la mise en ligne : ajouter un film, vérifier dans son dossier des morceaux d'environ 6 secondes (`video.m3u8`), puis le regarder et faire des sauts dans le film sur les appareils. En cas de souci : bouton Revert de la pull request.

### IMAGES-1 (session U, pull request n° 28, fusionnée, en ligne, version `d7be90e`, « tout est ok » de Lionel le 2026-12-03)

- Livré : la route `/api/media/grouped` ne renvoie plus de la distribution que les 10 premières personnes (celles que lit la recherche), avec nom, rôle et photo pour les 8 premières (celles que montre la fiche) et le nom seul pour les 9e et 10e ; du réalisateur, seulement le nom (texte ou `{ name }`, comme stocké). Réduction faite par une fonction pure et testée (`lib/catalog/catalog-credits.ts`). Rien d'autre ne change dans la réponse. Aucun écran de l'admin ne lit la distribution : pas de version complète à garder.
- La page des films n'utilise plus `nocache=true` : elle passe par la mémoire du serveur (5 minutes). Pour que la fraîcheur reste correcte, la mémoire est désormais aussi vidée à la fin d'une conversion (film ou épisode rendu visible), par le rattrapage toutes les 5 minutes, et par le scan, l'import, le nettoyage des films manquants et le vidage de la table de l'admin (la correction et la suppression d'un film la vidaient déjà). La date d'invalidation est gardée dans `globalThis`, pour être partagée par toutes les routes même si Next.js charge le module plusieurs fois. Défaut ancien corrigé : un appel avec `limit` remplaçait la mémoire par une liste tronquée.
- Tailles mesurées (avant compression), liste réelle de 523 films lue en lecture seule le 2026-12-03 : 6 951 767 octets avant, 1 055 077 après (moins 85 %). Distribution à 10 personnes complètes : 1 127 566. Le reste de la réponse (résumés surtout, 254 Ko) pèse 0,6 Mo à lui seul : passer sous 1 Mo demande que la fiche charge rôles et photos de ses 8 personnes à l'ouverture (mesuré : 743 499 octets), ce qui change la fiche : non fait, à décider. Jeu d'essai reproduisant les chiffres réels : 6 977 939 octets avant, 1 014 281 après.
- Vérifié par la session : tests unitaires (réduction, route : taille, champs, mémoire, invalidation, `limit`, `nocache`), lint, types, construction de production. Test de bout en bout ajouté : recherche par le nom d'un comédien (le dernier des 10 noms d'un film). Non lancés en local : les tests de bout en bout (le serveur local démarre le file watcher sur le dossier de films de l'ordinateur, branché sur la base de production) ; ils tournent sur la pull request.
- Même défaut ailleurs, non corrigé : la page des séries appelle `/api/series/list?nocache=true` (mémoire contournée à chaque visite). La route des séries n'a pas de distribution.
- Essai après la mise en ligne : page des films, recherche par un comédien et par un réalisateur, ouverture d'une fiche (distribution avec photos), puis une correction de film dans l'admin et un film supprimé, visibles sur la page des films au retour sur l'onglet. En cas de souci : bouton Revert de la pull request.

### IMAGES-2 (session V, pull request n° 29, fusionnée, en ligne, version `ba1d1f5`, essayée par Lionel le 2026-12-03)

- Livré : chaque image TMDB est demandée dans la taille de son emplacement. Un seul module décide des tailles (`lib/images/tmdb-image.ts`, testé), un composant `TmdbImage` le branche sur next/image (un « loader » TMDB : le navigateur choisit dans `srcset` selon la taille affichée et la densité de l'écran, le loader demande la taille TMDB immédiatement supérieure). Les attributs `sizes` sont réunis dans `lib/images/image-sizes.ts`. Les largeurs proposées au navigateur (`next.config.js`) sont exactement celles de TMDB. Aucune écriture en base : les adresses stockées ne changent pas.
- Règles : plus aucune image « original » ; fonds plein écran (en-tête, fiche, couverture de la bande-annonce, affiche du lecteur) plafonnés à `w1280` (`w780` sur un téléphone peu dense) ; jaquettes `w342` ou `w500` selon la densité, `w154` ou moins pour les petites vignettes ; portraits `w185` ; images d'épisodes `w92` à `w500`, toujours par `/api/proxy-image`.
- Plus rien ne passe par l'optimiseur d'images de Next.js sur le NAS : la recherche rapide, la couverture de la bande-annonce, les vignettes d'épisodes du lecteur et une vignette de l'admin y passaient. Préconnexion à `image.tmdb.org` ajoutée.
- Poids mesurés le 2026-12-03 sur 8 films tirés au hasard (moyennes TMDB) : fond `original` 688 Ko, `w1280` 130 Ko, `w780` 54 Ko ; jaquette `w500` 77 Ko, `w342` 40 Ko, `w154` 12 Ko. Page des films au premier affichage (en-tête + 2 rangées visibles) : ordinateur dense, 13 images, de 1 616 Ko à 1 058 Ko (moins 35 %) ; téléphone dense, 7 images, de 1 152 Ko à 594 Ko (moins 48 %). Ouverture d'une fiche : fond de 688 Ko à 130 Ko sur les deux (moins 81 %), photos de la distribution inchangées (`w185`). Jaquettes inchangées sur écran dense (`w500`), plus légères sur écran simple (`w342`).
- Vérifié par la session : tests unitaires (module et composant : chaque type d'image, adresses non TMDB et mal formées, correspondance largeur vers taille, détour par le proxy, largeurs de `next.config.js`), lint, types, construction de production. Le serveur local n'a pas été lancé (base de production) : tests de bout en bout sur la pull request.
- Relecture de l'orchestration (2026-12-03, lecture seule) : rien de bloquant. Les vignettes d'épisodes passent une seule fois par le proxy (le lecteur ne reçoit plus d'adresses déjà passées par le proxy, aucun double détour possible). Les images qui ne viennent pas de TMDB (image de remplacement, téléversement Supabase) sont affichées telles quelles, sans l'optimiseur. Les largeurs proposées au navigateur s'arrêtent à 1920 (avant : jusqu'à 3840), sans effet sur TMDB dont les fonds sont plafonnés à `w1280`. Seul compromis visible possible : un fond `w1280` sur un très grand écran dense, d'où l'essai à l'œil de Lionel.
- Limites signalées par la session : les images d'épisodes restent en `w500` sur ordinateur (un réglage de Next.js écarte les petites largeurs quand la taille est en pourcentage de l'écran) ; l'écran de choix d'un fond dans l'admin reçoit toujours des adresses « original » et enregistre le fond choisi en « original » (affiché réduit partout depuis IMAGES-2) ; les attributs `sizes` recopient les largeurs du CSS : `lib/images/image-sizes.ts` est à tenir à jour si une carte change de taille.
- Code mort laissé tel quel : `components/MediaCard.tsx`, `components/MovieModal/MovieModal.tsx`, `components/MediaValidator/` (importés nulle part).
- Essai visuel par Lionel après la mise en ligne : netteté des fonds sur son plus grand écran (passage voulu de « original » à `w1280`), jaquettes sur téléphone et télé, une fiche de série avec ses épisodes, le lecteur (liste des épisodes et épisode suivant). En cas de souci : bouton Revert de la pull request.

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
| CONTINUER | Un clic sur la jaquette reprend la lecture, bouton « i » pour la fiche | Faite, fusionnée (pull request n° 8), essayée par Lionel sur ordinateur |
| TESTS-RAPIDES | Tests de bout en bout plus rapides sur GitHub, annulation des passages en double | Faite, fusionnée (pull request n° 9), environ 3 min 30 |
| INVITATIONS-0 (ex A3, découpée en trois) | Envoi des courriels par Resend | Faite le 2026-12-01 |
| INVITATIONS-1 | Page « Choisissez votre mot de passe », « Mot de passe oublié », retrait de « Créer un compte » | Faite, fusionnée (pull request n° 10), parcours complet essayé par Lionel le 2026-12-02 |
| INVITATIONS-2 | Inviter par courriel depuis l'admin : inviter, afficher l'état, renvoyer | Faite, fusionnée (pull request n° 11), parcours réel essayé par Lionel le 2026-12-02 |
| LECTURE-1 (ex étape B, découpée en quatre) | Servir les morceaux sans vérifications ni journaux inutiles, nom de morceau contrôlé, étiquette « privé » | Faite, fusionnée (pull request n° 12), en ligne (version `478bb1e`), essayée par Lionel le 2026-12-02 |
| FIN-DE-LECTURE | Un film ou un épisode regardé jusqu'au générique est déclaré terminé : il repart du début et sort de « Continuer le visionnage » | Faite, fusionnée (pull request n° 13), en ligne (version `14984ff`), essayée par Lionel le 2026-12-02 |
| ACCENTS | Rendre lisibles les 34 films et 14 épisodes dont le nom de fichier a ses accents écrits en deux caractères | Faite, fusionnée (pull request n° 14), en ligne (version `f3322cc`), essayée par Lionel le 2026-12-02 |
| LECTURE-2 | Le lecteur face aux erreurs, pour des fichiers déjà prêts : arrêt rapide et message clair sur un morceau absent, patience sur une coupure passagère, un seul jeu de réglages, fin des messages de transcodage | Faite, fusionnée (pull request n° 15), en ligne (version `4ff135e`), essayée par Lionel le 2026-12-02 |
| LECTURE-2B | Durée du film donnée par la liste de lecture, sans analyse du fichier d'origine à chaque lancement, et remise à zéro quand on enchaîne deux épisodes | Faite, fusionnée (pull request n° 16), en ligne (version `4e3614d`), essayée par Lionel le 2026-12-02 |
| LECTURE-3A | Connexion expirée, côté serveur : le renouvellement fait au chargement d'une page renvoie la connexion complète au navigateur ; refus net des routes d'administration appelées sans connexion | Faite, fusionnée (pull request n° 17), en ligne (version `7ca9b38`) |
| LECTURE-3B | Connexion expirée, côté navigateur : sur un refus du serveur, renouvellement automatique et nouvel essai, sinon retour à la page de connexion puis à l'endroit quitté. Positions de lecture toujours enregistrées. Les écrans de l'admin sont repris dans ADMIN | Faite, fusionnée avec son correctif de la déconnexion (pull requests n° 18 et 19), en ligne (version `9db36f3`), essayée par Lionel le 2026-12-02 |
| LECTURE-4 | Rangée « Continuer le visionnage » : le lecteur démarre tout de suite pour un épisode repris, message clair si la série ne se charge pas | Faite, fusionnée (pull request n° 20), en ligne (version `6b4cd04`), essayée par Lionel le 2026-12-02 |
| LECTURE-5 | Fiche d'une série : proposer de reprendre l'épisode en cours ou l'épisode qui suit le dernier épisode vu, marquer les épisodes vus | Faite, fusionnée (pull request n° 22), en ligne (version `57122a4`), essayée par Lionel le 2026-12-02 |
| SONDE | Mesurer sur le NAS ce que la puce graphique sait faire et à quelle vitesse (commandes collées par Lionel, rien de modifié) | Cinq sondes faites le 2026-12-02 (résultats dans « Tâche en cours »). Terminée |
| TRANSCODAGE-1 | La conversion se suspend quand quelqu'un regarde, puis reprend où elle en était | Faite, fusionnée (pull request n° 23), en ligne (version `909d87c`). Essai réel le jour où un film est en conversion |
| PILOTE | Installer le pilote complet de la puce graphique dans le conteneur (vitesse multipliée par quatre environ, réduction d'image et débit variable possibles) | Faite, fusionnée (pull request n° 24), en ligne (version `303fef9`), contrôlée sur le NAS le 2026-12-02 |
| TRANSCODAGE-2 | Morceaux de 6 secondes pour les nouveaux films, image clé toujours toutes les 2 secondes | Faite, fusionnée (pull request n° 27), en ligne (version `5dbaec1`). Essai sur un vrai film : à faire |
| TRANSCODAGE-3 | Plafond 1080p pour les nouveaux films 4K, par la puce, et passage à l'encodeur complet à qualité 25 (environ 30 % de place en moins à qualité mesurée égale ; un film 4K de 2 heures : environ 4,5 Go au lieu de 14) | Faite, fusionnée (pull request n° 26), en ligne (version `606e41b`). Essai réel avec un film ajouté : à faire |
| TRANSCODAGE-4 | Décodage des films HEVC par la puce graphique, image gardée dans la puce jusqu'à l'encodeur, avec repli automatique sur la méthode actuelle si la puce échoue. Ni la taille de l'image ni les réglages de l'encodeur ne changent | Faite, fusionnée (pull request n° 25), en ligne (version `e2fc730`), image contrôlée sur le NAS le 2026-12-03 |
| TRANSCODAGE-5 | Conversion des couleurs HDR | À faire en dernier. Par le processeur (mesuré : 0,45, soit environ 5 heures pour un film de 2 h 20), ou par `tonemap_opencl` (à sonder). Par la puce seule : impossible. Formule mixte puce et processeur : plus lente (0,20), abandonnée |
| IMAGES-1 (chantier IMAGES, demandé par Lionel le 2026-12-03, mesures dans DECISIONS.md) | Alléger la liste des films envoyée au navigateur : distribution réduite aux personnes et aux champs que les écrans lisent, et page des films servie par la mémoire du serveur. Objectif : de 7,5 Mo à moins de 1 Mo avant compression | Faite, fusionnée (pull request n° 28), en ligne (version `d7be90e`) : 6,95 Mo ramenés à 1,06 Mo. « Tout est ok » de Lionel le 2026-12-03 |
| IMAGES-2 | Tailles des images : plus aucune image « original », fonds en `w1280` ou `w780` selon l'emplacement, jaquettes et vignettes choisies par le navigateur selon la taille affichée et la densité de l'écran | Faite, fusionnée (pull request n° 29), en ligne (version `ba1d1f5`), essayée par Lionel le 2026-12-03 (« c'est ok ») |
| RÔLES (petite tâche, demandée par Lionel le 2026-12-03) | Sous les photos de la distribution (fiche d'un film et page `/movie/[id]`), le rôle tient sur deux lignes au plus, terminées par « … », texte complet au survol | Faite, fusionnée (pull request n° 30), en ligne (version `90be077`), tests verts sur `main` |
| IMAGES-3A | Listes du catalogue (films et séries) : le serveur répond « rien n'a changé » (304, sans contenu) quand le navigateur a déjà la bonne version ; la page des séries passe par la mémoire du serveur (elle la contournait avec `nocache=true`) ; `nocache` et `all` réservés aux administrateurs sur ces routes | Prompt remis le 2026-12-03, session X |
| IMAGES-3B | Images d'épisodes et affiche plein écran du lecteur demandées directement à TMDB, sans détour par le NAS (`/api/proxy-image`), après avoir retrouvé pourquoi ce détour existe | À faire |
| MÉNAGE (ex étape D) | Code jamais utilisé, restes de pCloud et du temps réel, puis inventaire du NAS en lecture seule (dossiers transcodés orphelins ou incomplets), vérification planifiée des disques | À faire |
| ADMIN (ex étape E) | Refonte en 4 entrées (Tableau de bord, Médiathèque, Transcodage, Personnes), un seul chiffre par sujet, identité Pixel Poule (charger `brand-pixel-poule` avant toute maquette), masquer les comptes `e2e-*`, annuler une invitation et supprimer un compte depuis l'admin (en traitant le cas des demandes de médias, voir « À savoir ») | À faire |
| FRONT (ex étape F) | Identité Pixel Poule sur les pages vues par les utilisateurs | À faire |
| Plus tard | Mise à jour et redémarrage du NAS (allumé depuis 284 jours), montée de version de Next.js et des actions GitHub (fin annoncée de Node 20) | À planifier |

## Sessions

| Lettre | Mandat | État |
|---|---|---|
| A | Étape A (A1, A1b, A2, A2d) | Close le 2026-12-01 |
| B | AUTO-1, AUTO-2, REPRISE, USERS-KEY | Close le 2026-12-01 |
| C | CONTINUER | Close le 2026-12-01 |
| D | TESTS-RAPIDES | Close le 2026-12-01 |
| E | INVITATIONS-1 | Close le 2026-12-02 |
| F | INVITATIONS-2 | Close le 2026-12-02 |
| G | LECTURE-1 | Close le 2026-12-02 |
| H | FIN-DE-LECTURE | Close le 2026-12-02 |
| I | ACCENTS | Close le 2026-12-02 |
| J | LECTURE-2 | Close le 2026-12-02 |
| K | LECTURE-2B | Close le 2026-12-02 |
| L | LECTURE-3A | Close le 2026-12-02 |
| M | LECTURE-3B et correctif de la déconnexion | Close le 2026-12-02 |
| N | LECTURE-4, puis correctif de la page d'erreur à l'ouverture d'un film (bande-annonce) | Close le 2026-12-02 |
| O | LECTURE-5 | Close le 2026-12-02 |
| P | TRANSCODAGE-1 | Close le 2026-12-02 (pull request n° 23 fusionnée, en ligne) |
| Q | PILOTE | Close le 2026-12-02 (pull request n° 24 fusionnée, en ligne, contrôlée) |
| R | TRANSCODAGE-4 | Close le 2026-12-03 (pull request n° 25 fusionnée, en ligne, image contrôlée) |
| S | TRANSCODAGE-3 | Close le 2026-12-03 (pull request n° 26 relue, fusionnée, en ligne) |
| T | TRANSCODAGE-2 | Close le 2026-12-03 (pull request n° 27 relue, fusionnée, en ligne) |
| U | IMAGES-1 | Close le 2026-12-03 (pull request n° 28 relue, fusionnée, en ligne) |
| V | IMAGES-2 | Close le 2026-12-03 (pull request n° 29 relue, fusionnée, en ligne, tests verts sur `main`) |
| W | RÔLES | Close le 2026-12-03 (pull request n° 30 relue, fusionnée, en ligne, tests verts sur `main`) |
| X | IMAGES-3A | Prompt remis à Lionel le 2026-12-03, rapport attendu |

## Points en suspens (décisions de Lionel)


1. Admin en 4 entrées : direction proposée, pas encore validée explicitement. À valider avant la maquette.
2. Ménage du code : accord de principe pas encore donné explicitement.
3. Plusieurs qualités par film : à trancher après TRANSCODAGE, avec des chiffres. Demande des disques plus grands (volume plein à 83 %, 1,2 To libres, dont 2,8 To de films transcodés).
4. Marge de lecture de 4 heures après retrait d'un accès : retenue par défaut, Lionel n'a pas objecté.
5. Essai sur télé Samsung depuis la connexion obligatoire : à confirmer. Il couvre maintenant aussi CONTINUER : la jaquette, le « i » et la croix s'atteignent à la télécommande, et OK sur la jaquette lance la lecture.
6. `test@test.com` figure encore dans la liste des administrateurs du fichier `.env` du NAS (le compte n'existe plus, l'inscription est fermée, donc sans risque immédiat). À retirer lors d'une intervention sur le NAS.
7. Vérification planifiée des disques et des données du NAS : proposée une fois par trimestre, la nuit. Dernière vérification des données le 27 février 2026.

## Travailler avec Lionel sur ce projet

- Il avance vite et met en ligne tout de suite quand il le peut. Il répond souvent d'un mot (« oui », « fusionné ») ou par une capture d'écran.
- Il veut que le maximum se fasse tout seul, et un moyen simple et sûr dans l'admin de LEON plutôt que dans les tableaux de bord des fournisseurs.
- Il colle les prompts dans la session Claude Code et rapporte les rapports. Il lui arrive de coller deux fois le même prompt : la session le signale, rien à refaire.
- Il enchaîne volontiers plusieurs tâches dans la même soirée. L'attente lui pèse : mesurer et raccourcir ce qui est lent plutôt que lui demander de patienter.
- Pour un réglage dans un tableau de bord (Supabase, Cloudflare, Resend), le guider une étape à la fois et lui demander une capture d'écran : c'est plus fiable qu'une description. Il ne faut jamais lui demander une clé ou un mot de passe, ni en texte ni en capture.
- Quand il répond « ok », vérifier s'il veut dire « compris » ou « essayé, ça marche ».

## À savoir pour la suite (courriels)

- Supabase met une dizaine de minutes à prendre en compte un modèle de courriel modifié. En attendant, il retombe en silence sur son modèle anglais d'origine.
- « Mot de passe oublié » : LEON limite les demandes à 5 par quart d'heure et par connexion. Supabase impose en plus un délai entre deux envois vers la même adresse. LEON affiche le même message dans tous les cas.
- Invitations : 10 envois par quart d'heure et par administrateur. Ces limites sont tenues en mémoire, donc remises à zéro à chaque redémarrage de LEON.
- Les liens des courriels (invitation et mot de passe oublié) sont valables 24 heures : réglage « Email OTP Expiration » à 86400 dans Supabase (Authentication, Sign In / Providers, Email). Supabase peut afficher un avertissement de sécurité à ce sujet : c'est un choix assumé.
- Les deux modèles installés dans Supabase (« Reset password » et « Invite user ») ont leur source dans `supabase/email-templates/`. Supabase ne les lit pas dans le dépôt : toute modification doit être recollée à la main dans le tableau de bord (Authentication, Emails, Templates), puis vérifiée après rechargement de la page.
- Le premier courriel, envoyé avec le modèle anglais d'origine et un lien vers Supabase, tombait dans les indésirables de Gmail. Avec le modèle français et le lien vers leon.direct, il arrive en boîte de réception.
- Supprimer un compte : pour l'instant dans Supabase (Authentication, Users, trois points, Delete user). La suppression emporte le profil, les favoris, les positions de lecture et l'historique de la personne. Elle est refusée si la personne a fait une demande de média (table `media_requests`) : cas à traiter dans ADMIN.
- Diagnostic : le journal de Supabase Auth, lisible par le connecteur, montre chaque demande d'envoi (acceptée ou refusée) et les rechargements de configuration, mais pas le contenu des courriels.

## Constats de l'admin vue en production (2026-12-01)

- Chiffres contradictoires : tableau de bord « 19 % transcodés », écran transcodage « 100 / 100 films » et « Transcodés (0) » sur la même page, alors que 528 dossiers existent. Stockage « 1747,4 GB » contre 2,8 To transcodés et 5,8 To utilisés. Durée totale « 16 h » pour 522 films. « 1 spectateur actif » quand l'écran Activité indique 0.
- Tableau de bord : les titres des quatre actions rapides sont noirs sur fond sombre, illisibles. Dans Statistiques, les affiches récentes ont des tailles différentes.
- Statistiques répète le tableau de bord. Scanner est une section entière pour des actions que la page dit elle-même rarement utiles. Bibliothèque n'affiche rien tant qu'on ne cherche pas. Affiches met plusieurs secondes à charger pour dire qu'il n'y a rien à valider. Activité et Utilisateurs montrent les mêmes personnes sous deux angles.
- Code de l'admin : déjà découpé en composants et crochets. Une seule feuille de style de 3 076 lignes, 61 classes définies plusieurs fois, 18 jamais utilisées, 87 couleurs, 277 styles en ligne.

## Défauts connus à planifier

- ÉTIQUETTE (petite tâche à part, relevée par la session S) : l'étiquette de qualité d'un film (`media.quality`, par exemple « 4K ») vient du nom ou de la taille du fichier d'origine, elle est réécrite à chaque scan et affichée sur la fiche et le bouton de lecture. Un nouveau film 4K sera donc annoncé « 4K » alors qu'il est servi en 1080p. La correction doit laisser « 4K » aux anciens films réellement convertis en 4K.
- Accès trop large sur la liste des films (constat de la session U, 2026-12-03) : tout utilisateur connecté peut appeler `/api/media/grouped` avec `all=true` (liste aussi les films pas encore convertis, paramètre que personne n'utilise) ou `nocache=true` (contourne la mémoire du serveur). Sans gravité, à réserver aux administrateurs dans une tâche qui touche cette route.
- Transcodage, constats de la session P (défauts anciens, non touchés) : l'action « nettoyer les incomplets » de l'admin supprime tout dossier en cours de conversion, y compris celui de la conversion active. Les actions « Démarrer » et « Reprendre » ne répondent à l'admin qu'une fois toute la file terminée. La pause manuelle tue la conversion et la recommence de zéro : à faire passer par le même gel que la lecture, dans une petite tâche à part. L'extraction des sous-titres, au début de chaque conversion, lit le fichier d'origine en entier sans priorité basse et n'est pas gelée si quelqu'un lance un film entre-temps. Une mise à jour du conteneur fait toujours repartir de zéro la conversion en cours. Constat de la session T (2026-12-03) : ce même bouton juge un dossier sans marque de fin au nombre de morceaux (moins de 10 = incomplet, donc supprimé) ; avec des morceaux de 6 secondes, une vidéo terminée de moins d'une minute environ pourrait être visée (moins de 20 secondes avant). Le scanner applique le même seuil, avec pour effet une reconversion et non une suppression. Correction à prévoir : juger sur « liste terminée et tous les morceaux présents » ou sur la durée totale. D'ici là, Lionel évite ce bouton.
- Films 4K HDR déjà convertis (huit parmi les plus gros films) : convertis en 4K et sans traitement du HDR, donc couleurs probablement ternes et fichiers très lourds. Une fois TRANSCODAGE-3 et 5 faits, proposer à Lionel de les reconvertir, par exception à la règle « aucun film existant n'est retranscodé ». Décision à lui.
- Tests sur GitHub : le dossier des captures conservées en cas d'échec est corrigé dans la pull request n° 22. À confirmer au prochain échec réel d'un test : des images doivent alors être téléchargeables depuis la page du passage.
- Connexion, constats de la session L : si Supabase est injoignable, une page peut attendre jusqu'à 30 secondes pendant que le renouvellement réessaie (comportement de la bibliothèque). Si un très ancien jeton de renouvellement était rejoué longtemps après, Supabase révoquerait toute la connexion de l'appareil : cas non reproduit, à garder en tête si un appareil se déconnecte sans raison.
- Retour après connexion : quand le serveur renvoie une personne déconnectée vers la page de connexion, il ne garde que la page demandée, sans ses paramètres (par exemple une recherche). Petit défaut, à corriger dans une tâche qui touche au contrôle d'accès du serveur.
- Cas limite connu : si le NAS ne joint plus Supabase alors que le navigateur le joint, LEON refuse une connexion pourtant valide. L'onglet fait alors un aller-retour par la page de connexion puis reste avec un catalogue vide, comme avant LECTURE-3B.
- Lecteur, après LECTURE-2 : sur un morceau absent, le bouton « Réessayer » redonne le même message pendant une heure (la liste de lecture reste dans le cache du navigateur). Le délai d'attente du premier octet est passé de 30 à 15 secondes : si des disques en veille mettaient plus longtemps à répondre, le lecteur réessaierait de lui-même. Une connexion si lente qu'un morceau met plus de 30 secondes fait abandonner après une minute (délai inchangé).
- RÔLES (relevé par Lionel le 2026-12-03, défaut ancien) : sur la fiche d'un film, le texte du rôle sous chaque photo de la distribution n'a aucune limite de longueur. Pour un film à sketches (rôle TMDB du genre « The Father (segment ...) / Policeman (segment ...) / ... »), il occupe une vingtaine de lignes. Correction acceptée par Lionel le 2026-12-03 (tâche RÔLES, session W) : deux lignes au plus, terminées par « … », texte complet au survol. Présent avant IMAGES-1 et IMAGES-2 (aucune limite dans la feuille de style de la fiche).
- Pour MÉNAGE (constat de la session V, 2026-12-03) : `components/MediaCard.tsx`, `components/MovieModal/MovieModal.tsx` et `components/MediaValidator/` ne sont importés nulle part. Pour ADMIN : l'écran de choix d'un fond enregistre le fond en « original » (sans effet à l'affichage depuis IMAGES-2).
- Pour MÉNAGE : la documentation Cursor (`.cursor/rules/ffmpeg-streaming.mdc`, `.cursor/agents/streaming-specialist.md`) cite d'anciens réglages du lecteur, et la mesure de la qualité de connexion du lecteur ne sert plus à rien.
- Accents, ce qui reste après ACCENTS (pour MÉNAGE) : le scanner, la file de transcodage, la suppression d'un média et le marquage « transcodé » recalculent chacun de leur côté le nom du dossier transcodé. Ils fonctionnent aujourd'hui parce qu'ils partent du nom tel qu'il est sur le disque ou en base. Si un chemin leur arrivait dans l'autre écriture, un film pourrait être transcodé une seconde fois à côté, ou une suppression ne rien supprimer sans le dire. À faire passer par la fonction partagée `lib/transcoded-dir.ts`. Aussi : l'aperçu de suppression ne regarde jamais le dossier des séries, et la route `app/api/hls/subtitles` ne passe pas par le contrôle général des chemins.
- Les 34 films et 14 épisodes concernés par ACCENTS n'ont pas été vérifiés un par un : seul Kiki a été examiné sur le NAS. Si l'un d'eux ne démarre toujours pas après ACCENTS, c'est une autre cause.
- Lecture directe (hors films pré-transcodés) : si le navigateur ne sait pas lire la durée d'un fichier, elle reste à 0:00 depuis LECTURE-2B (avant, le serveur la donnait). Cas théorique aujourd'hui, toute la lecture étant pré-transcodée. La route d'analyse `app/api/video-duration` n'est plus appelée par le lecteur : à supprimer dans MÉNAGE avec son test de protection.
- Fiche d'une série : elle ouvre toujours sa liste d'épisodes sur la première saison, même si l'épisode proposé est dans une autre saison. Petit défaut relevé par la session O, à traiter avec FRONT ou à part.
- Le seuil « terminé » est fixé à 95 % de la durée. Pour un film dont le générique commence avant, quitter au début du générique laisse une reprise dans le générique. À revoir seulement si Lionel le remarque.
- À chaque lancement d'un film, LEON fait analyser le fichier d'origine pour connaître sa durée, et le lecteur garde des réglages et des messages de l'époque du transcodage en direct (jusqu'à 2 ou 3 minutes d'insistance sur un morceau manquant). À traiter dans LECTURE-2.
- Aucun écran ne réagit à une connexion refusée par le serveur (une cinquantaine d'appels, aucun ne traite le refus). Si la connexion expire en plein film, la vidéo continue mais la position n'est plus enregistrée, sans message. À traiter dans LECTURE-3.
- Soupçon à vérifier dans LECTURE-3 : quand le serveur renouvelle la connexion au chargement d'une page, il semble ne renvoyer au navigateur que le dernier fragment de la nouvelle connexion (elle est rangée en plusieurs fragments). Ce serait une cause possible des appareils qui ne renouvellent pas leur connexion.
- (Fait dans ACCENTS : les routes des pistes et des sous-titres utilisent désormais la recherche partagée du dossier transcodé.)
- Deux appels internes échouent en silence depuis avant l'audit : la vérification de cohérence qui relance le scan des séries, et l'ajout automatique au transcodage après un import manuel (ils partent sans connexion vers des routes d'administration).
- Base Supabase : la fonction `record_watch_completion` peut être appelée sans connexion, la protection contre les mots de passe compromis est désactivée, sept fonctions sans chemin de recherche fixé, règles de `watch_history` à revoir (lecture des lignes sans utilisateur). Trois lignes de positions sans utilisateur, laissées par d'anciens tests, sont invisibles et peuvent être supprimées avec l'accord de Lionel.
- Tests de bout en bout : deux à trois tests ont parfois besoin d'un second essai (favoris, page des séries). Le projet Playwright « user » tourne bien sur GitHub ; seul « player » n'y tourne pas, faute d'accès aux films.
- Test de recherche fragile (attente fixe de 500 ms) : à corriger dans MÉNAGE, ce qui permettra de repasser le projet « user » en parallèle.
- `next start` affiche un avertissement avec la configuration standalone. Une montée de version de Next.js pourrait casser le lancement des tests sur GitHub.
- Tests sur GitHub : ils tournent en trois étapes successives. Si la première échoue, les suivantes ne tournent pas. Les polices asiatiques, thaïes et cyrilliques n'y sont plus installées (sans effet tant qu'aucun test ne compare d'images).
- Route d'invitation appelée sans connexion : elle répond par une redirection vers la connexion et non par un refus net (c'est le contrôle d'accès général qui répond en premier). Sans risque, à harmoniser dans LECTURE avec la redirection propre.
- Invitation acceptée mais mot de passe refusé par Supabase : le compte est actif sans mot de passe et « Renvoyer » n'est plus proposé. La personne s'en sort par « Mot de passe oublié ». Cas rare.
- Filtre qui retire le jeton des liens avant l'envoi à Sentry : testé sur des événements simulés, pas observé dans Sentry en production.
- Écran de l'admin : pas encore de bouton pour annuler une invitation ni supprimer un compte (prévu dans ADMIN).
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

Aucune copie de travail (vérifié le 2026-12-03 : seul le dossier principal existe). Le dossier local est sur la branche `fix/cast-role-clamp` (RÔLES, voir « À faire en premier »). Des branches déjà fusionnées subsistent, en local ou sur GitHub (`fix/session-refresh-cookies`, `perf/player-duration-from-playlist`, `fix/player-ready-files`, `fix/accented-filenames`, `fix/playback-completion`, `perf/hls-segment-serving`, `feat/admin-invitations`, `feat/password-reset`, `ci/faster-e2e`, `ci/fix-e2e-runner`, `ci/post-deploy-check`, `feat/continue-watching-direct-resume`, `feat/update-when-idle`, `fix/api-auth`, `fix/playback-positions-per-user`, `fix/users-route-service-client`) : à supprimer dans MÉNAGE.

## Dossiers et accès nécessaires

- Code : `/Users/lionelvernay/Documents/Cursor/LEON` (dépôt GitHub `StudioPixelpoule/LEON`, branche `main`). L'orchestration n'a pas d'accès direct à GitHub : les sessions Claude Code l'ont (commande `gh`).
- Depuis la liaison avec l'ordinateur de Lionel, l'orchestration peut lire l'état Git du dossier (lecture seule, avec `GIT_OPTIONAL_LOCKS=0`, jamais de commande d'écriture) et interroger `https://leon.direct/api/health` pour suivre une mise en ligne. C'est ainsi qu'elle relit le code d'une branche avant fusion et qu'elle annonce à Lionel le changement de version.
- Supabase : projet LEON, identifiant `vjgflvphprmuxsfwmhyo`, accessible à l'orchestration par connecteur (lecture, SQL, migrations). Le connecteur donne aussi accès aux autres projets de Lionel : n'y pas toucher.
- Production : `https://leon.direct/api/health` (public : état, version, lecture en cours ou non). Toutes les autres routes exigent une connexion.
- NAS : `ssh pixel_admin@192.168.2.128` (réseau local), dossier `/volume1/docker/leon`, fichier `docker-compose.yml` (sauvegarde du 2026-12-01 à côté). Commandes : `/usr/local/bin/docker` et `/usr/local/bin/docker-compose`, avec sudo. Mot de passe saisi par Lionel uniquement : l'orchestration lui donne la commande, il colle le résultat. Pas d'accès administrateur pour l'orchestration (déconseillé et écarté).
- Navigateur intégré de l'app Claude : Lionel peut s'y connecter à l'admin de LEON (lecture libre) et à l'interface Synology `http://192.168.2.128:5000` (une approbation par action, donc lui faire ouvrir l'écran voulu puis le lire une fois).
- Comptes de test : `e2e-user@leon.direct` et `e2e-admin@leon.direct`. Mots de passe dans les secrets GitHub et dans `.env.test` local, jamais affichés.
- Resend : compte de Lionel, forfait Pro, domaine leon.direct vérifié (configuré automatiquement dans Cloudflare).
- Courriels de Supabase : envoyés par Resend (SMTP personnalisé), expéditeur « LEON » `ne-pas-repondre@leon.direct`.
- Supabase, URL Configuration : Site URL `https://leon.direct`, Redirect URLs `https://leon.direct/login` et `https://leon.direct/**`.
- Supabase, autres réglages faits à la main par Lionel : modèles de courriel « Reset password » et « Invite user » en français, durée des liens à 24 heures (86400).
- DNS : ligne DMARC ajoutée (`_dmarc`, `p=none`). Les courriels de leon.direct sont par ailleurs hébergés chez Hostinger (MX et SPF existants) : ne pas y toucher.
- Autres services : GitHub Actions, Cloudflare (tunnel, réglages SSL et DNS), Sentry.

## Prompt d'ouverture pour la prochaine conversation d'orchestration

```text
Je reprends le projet LEON, ma plateforme de streaming personnelle, qui est EN PRODUCTION. Charge la méthode de passation Pixel Poule (compétence methode-passation).

Demande l'accès au dossier /Users/lionelvernay/Documents/Cursor/LEON, puis lis PASSATION.md en entier et DECISIONS.md.

État : sont faits et en ligne le socle (connexion obligatoire, invitations, mises à jour automatiques), tout le chantier LECTURE, et le chantier TRANSCODAGE sauf le HDR (pause quand quelqu'un regarde, pilote complet de la puce, décodage HEVC par la puce, plafond 1080p, encodeur complet, morceaux de 6 secondes). Un premier film entier a été converti et lu avec succès. Chantier en cours : IMAGES. IMAGES-1 est en ligne (liste des films passée de 6,95 Mo à 1,06 Mo). IMAGES-2 (tailles des images) est livrée par la session V dans la pull request n° 29 et relue : où elle en est (fusionnée ou non, essai visuel fait ou non) est dans « À faire en premier ». Vérifie la version en service sur https://leon.direct/api/health. Les sessions A à U sont closes ; V se clôt après la fusion d'IMAGES-2.

Ensuite, dans l'ordre : IMAGES-3, puis TRANSCODAGE-5 (HDR, avec une sonde sur le NAS d'abord), puis les petites tâches ÉTIQUETTE et bouton « nettoyer les incomplets », puis MÉNAGE, ADMIN, FRONT.

Ce qui m'attend, sans rien bloquer : ajouter un film 4K pour voir le plafond 1080p et les morceaux de 6 secondes, regarder le nouveau format sur le téléphone et la télé, l'essai sur la télé Samsung, valider l'admin en 4 entrées avant sa maquette, l'accord de principe sur le ménage du code, et dire si on reconvertit les huit films 4K HDR existants une fois le HDR réglé.

Rappels : tu as accès à Supabase par connecteur (projet LEON seulement, identifiant vjgflvphprmuxsfwmhyo, toute écriture demande mon accord), pas à GitHub ni au NAS. Sur le NAS, tu me donnes la commande, je la lance et je colle le résultat ; ne me demande jamais de mot de passe. Depuis la liaison, tu peux lire l'état Git du dossier et suivre une mise en ligne (https://leon.direct/api/health), sans jamais lancer de commande Git d'écriture. Ne modifie pas les fichiers de suivi pendant qu'une session travaille. Une mise en ligne redémarre LEON : jamais de fusion pendant une conversion. Suis « À faire en premier » et ne me demande rien sur les fichiers de suivi. Résume l'état en cinq lignes, puis attends mon accord.
```

Décisions : voir `DECISIONS.md`.
