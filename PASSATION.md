# PASSATION : LEON

Mise à jour : 2026-12-02, 17 h 15 (troisième conversation d'orchestration)

## État du projet

- LEON est en production sur leon.direct (NAS Synology DS718+, Docker, Cloudflare Tunnel) : 5 utilisateurs, 2 comptes de test, 522 films, 42 séries. Version en service : `57122a4` (LECTURE-5, en ligne le 2026-12-02 à 16 h 48). Un compte d'essai créé par Lionel pour tester l'invitation existe peut-être encore : il peut le supprimer dans Supabase.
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
- Le chantier TRANSCODAGE est cadré et découpé en une sonde et cinq tâches, découpage accepté par Lionel le 2026-12-02. Deux choses lancées en même temps : la SONDE (une commande remise à Lionel, à coller sur le NAS, résultat attendu) et TRANSCODAGE-1 (session P ouverte, prompt remis, rapport attendu).
- Reste à faire, dans l'ordre : TRANSCODAGE (sonde, puis 1 à 5), MÉNAGE, ADMIN, FRONT.

## À faire en premier dans la prochaine conversation

1. Si Lionel colle le résultat de la SONDE : l'analyser (voir « Tâche en cours »), puis lui présenter les choix de TRANSCODAGE-3 à 5 avec des chiffres (taille par film selon le débit, vitesse de conversion, faisabilité du HDR). Si la sonde n'a pas été lancée, lui redonner la commande : elle est dans la conversation du 2026-12-02 et se reconstruit à partir de la description ci-dessous.
2. Si Lionel colle le rapport de la session P : l'analyser, relire la branche `feat/transcode-suspend-while-watching` depuis la liaison (lecture seule), puis lui dire s'il peut fusionner. La session ne fusionne pas.
3. Si le rapport n'est pas encore venu : lire l'état Git du dossier. Tant que `PASSATION.md` et `DECISIONS.md` sont modifiés sur `feat/series-next-episode` (branche fusionnée), le prompt de TRANSCODAGE-1 n'a pas été exécuté. Son préambule commence par `git stash`, `git checkout main`, `git pull`, `git stash pop`, création de la branche, puis commit `docs: update handover` des fichiers de suivi modifiés, tels quels.
4. Après chaque fusion, regarder le passage des tests sur `main`. Un échec « deux fois de suite » se diagnostique, même si le passage suivant est vert (voir DECISIONS.md).
5. À observer dans la durée, sans rien bloquer : le catalogue ne doit plus rester vide sur un appareil laissé ouvert plus d'une heure (LECTURE-3B), et la page « Une erreur est survenue » ne doit plus apparaître à l'ouverture d'un film.

## Tâche en cours

Chantier TRANSCODAGE. Il ne concerne que les films ajoutés à l'avenir : aucun film existant n'est retranscodé, et le lecteur lit l'ancien et le nouveau format. Lionel ajoute des films 1080p, mais aussi du 4K et du HDR, et la lecture saccade parfois quand une conversion tourne.

Constats à la lecture du code (2026-12-02) :
- La « pause » du transcodage tue la conversion en cours et la recommence de zéro. Rien ne suspend la conversion quand quelqu'un regarde, à part une priorité basse.
- Un film garde sa taille d'image d'origine (un film 4K reste en 4K). Qualité fixe (`global_quality 25`), plafond de débit probablement ignoré dans ce mode.
- Les films HEVC sont décodés par le processeur, la puce graphique ne sert qu'à l'encodage.
- Rien pour le HDR. Morceaux de 2 secondes.

SONDE (remise à Lionel le 2026-12-02, résultat attendu) : une commande à coller sur le NAS, qui lance un script dans le conteneur `leon`. Elle ne modifie rien et n'écrit que dans un dossier temporaire qu'elle efface. Elle affiche : la version de FFmpeg, les filtres disponibles (vaapi, tonemap), les modes de débit de l'encodeur, les profils de la puce, le codec et la taille d'image des 40 plus gros films, puis des essais de 15 secondes sur un film HEVC et sur un film HDR : méthode actuelle, décodage par la puce, plafond 1080p, qualité plafonnée, débit variable, conversion HDR. Pour chaque essai : réussite ou échec, vitesse, débit obtenu, taille d'image.

TRANSCODAGE-1, session P, branche `feat/transcode-suspend-while-watching`, prompt remis le 2026-12-02 : la conversion se suspend quand quelqu'un regarde (elle n'est pas tuée) et reprend où elle en était trois minutes après la fin de la lecture. Aucune conversion ne démarre pendant qu'on regarde. Contrôle par Lionel, quand un film sera en cours de conversion : lancer un film, vérifier dans l'admin que la conversion est suspendue, puis qu'elle reprend quelques minutes après l'arrêt de la lecture.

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
| SONDE | Mesurer sur le NAS ce que la puce graphique sait faire et à quelle vitesse (une commande collée par Lionel, rien de modifié) | Commande remise le 2026-12-02, résultat attendu |
| TRANSCODAGE-1 | La conversion se suspend quand quelqu'un regarde, puis reprend où elle en était | En cours, session P. L'orchestration relit, Lionel fusionne |
| TRANSCODAGE-2 | Morceaux de 6 secondes pour les nouveaux films | À faire |
| TRANSCODAGE-3 | Plafond 1080p et débit maîtrisé | À faire, après la sonde, avec des chiffres pour Lionel |
| TRANSCODAGE-4 | Décodage HEVC par la puce graphique, avec repli sur le processeur | À faire, après la sonde |
| TRANSCODAGE-5 | Conversion des couleurs HDR | À faire, après la sonde, peut-être abandonnée si la puce ne sait pas le faire |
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
| P | TRANSCODAGE-1 | Ouverte le 2026-12-02, prompt remis, rapport attendu |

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

- Tests sur GitHub : le dossier des captures conservées en cas d'échec est corrigé dans la pull request n° 22. À confirmer au prochain échec réel d'un test : des images doivent alors être téléchargeables depuis la page du passage.
- Connexion, constats de la session L : si Supabase est injoignable, une page peut attendre jusqu'à 30 secondes pendant que le renouvellement réessaie (comportement de la bibliothèque). Si un très ancien jeton de renouvellement était rejoué longtemps après, Supabase révoquerait toute la connexion de l'appareil : cas non reproduit, à garder en tête si un appareil se déconnecte sans raison.
- Retour après connexion : quand le serveur renvoie une personne déconnectée vers la page de connexion, il ne garde que la page demandée, sans ses paramètres (par exemple une recherche). Petit défaut, à corriger dans une tâche qui touche au contrôle d'accès du serveur.
- Cas limite connu : si le NAS ne joint plus Supabase alors que le navigateur le joint, LEON refuse une connexion pourtant valide. L'onglet fait alors un aller-retour par la page de connexion puis reste avec un catalogue vide, comme avant LECTURE-3B.
- Lecteur, après LECTURE-2 : sur un morceau absent, le bouton « Réessayer » redonne le même message pendant une heure (la liste de lecture reste dans le cache du navigateur). Le délai d'attente du premier octet est passé de 30 à 15 secondes : si des disques en veille mettaient plus longtemps à répondre, le lecteur réessaierait de lui-même. Une connexion si lente qu'un morceau met plus de 30 secondes fait abandonner après une minute (délai inchangé).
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

Aucune copie de travail. Le dossier local est resté sur la branche `feat/series-next-episode`, fusionnée (voir « À faire en premier »). Des branches déjà fusionnées subsistent, en local ou sur GitHub (`fix/session-refresh-cookies`, `perf/player-duration-from-playlist`, `fix/player-ready-files`, `fix/accented-filenames`, `fix/playback-completion`, `perf/hls-segment-serving`, `feat/admin-invitations`, `feat/password-reset`, `ci/faster-e2e`, `ci/fix-e2e-runner`, `ci/post-deploy-check`, `feat/continue-watching-direct-resume`, `feat/update-when-idle`, `fix/api-auth`, `fix/playback-positions-per-user`, `fix/users-route-service-client`) : à supprimer dans MÉNAGE.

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

État : audit et corrections faits le 2026-12-01 (NAS désengorgé, connexion obligatoire partout, inscription fermée, chiffrement forcé, reprise de lecture réparée et personnelle, circuit de livraison automatisé). Faits ensuite, tous en production : CONTINUER (reprise directe depuis « Continuer le visionnage »), TESTS-RAPIDES (tests en 3 min 30) et le chantier INVITATIONS au complet (courriels envoyés par Resend au nom de LEON, « Mot de passe oublié », page « Choisissez votre mot de passe », invitation d'une personne depuis l'admin, liens valables 24 heures). J'ai essayé moi-même les parcours réels le 2026-12-02 : tout fonctionne. Version en service : 57122a4, à vérifier sur https://leon.direct/api/health.

LECTURE est cadrée et découpée en quatre tâches (LECTURE-1 à LECTURE-4, voir le plan de la passation). LECTURE-1 est faite, en ligne et essayée par moi. Deux défauts anciens, découverts pendant l'essai, sont corrigés, en ligne et essayés eux aussi : un film regardé jusqu'au générique redémarrait presque à la fin (FIN-DE-LECTURE), et 34 films à nom accentué ne démarraient pas (ACCENTS). Version en service : f3322cc.

LECTURE-2 (le lecteur face aux erreurs) et LECTURE-2B (durée du film sans analyse du fichier d'origine) sont faites, en ligne et essayées par moi. Le chantier LECTURE est terminé, en ligne et essayé par moi le 2026-12-02 : lecteur plus robuste face aux erreurs, durée sans analyse du fichier d'origine, connexion expirée renouvelée en silence, reprise immédiate d'un épisode depuis « Continuer le visionnage », fiche d'une série qui propose le bon épisode et marque les épisodes vus. Deux vieux défauts ont aussi été corrigés grâce aux tests automatiques (déconnexion, page d'erreur à l'ouverture d'un film).

Le chantier TRANSCODAGE est cadré et découpé (voir le plan et « Tâche en cours » de la passation). Deux choses sont lancées : une sonde, c'est-à-dire une commande que je dois coller sur le NAS et dont je te rapporterai le résultat, et la tâche TRANSCODAGE-1 (suspendre la conversion quand quelqu'un regarde), confiée à la session P. Les sessions A à O sont closes.

À faire en premier : suis la section « À faire en premier » de la passation. Si je te colle le résultat de la sonde, analyse-le et présente-moi les choix de qualité et de débit avec des chiffres. Si je te colle le rapport de la session P, relis sa branche avant que je fusionne. Ne me demande rien sur les fichiers de suivi.

Points qui m'attendent, sans rien bloquer : l'essai sur la télé Samsung (connexion obligatoire et rangée « Continuer le visionnage »), la validation de l'admin en 4 entrées avant sa maquette, l'accord de principe sur le ménage du code.

Rappels : tu as accès à Supabase par connecteur (projet LEON seulement, toute écriture demande mon accord), pas à GitHub ni au NAS. Depuis la liaison, tu peux lire l'état Git du dossier et suivre une mise en ligne, sans jamais lancer de commande Git d'écriture. Ne modifie pas les fichiers de suivi pendant qu'une session travaille, fais-les mettre à jour par la session. Résume l'état en cinq lignes, puis attends mon accord.
```

Décisions : voir `DECISIONS.md`.
