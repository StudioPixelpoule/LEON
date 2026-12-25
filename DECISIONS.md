# DÉCISIONS : LEON

## 2026-12-01 : ordre des corrections après l'audit
- Décision : étapes A (protéger et désengorger), B (lecture), C (transcodage), D (ménage), E (admin), dans cet ordre.
- Pourquoi : la saturation du NAS et les accès sans connexion pèsent sur tous les utilisateurs, le reste est du confort.
- Prise par : Lionel, sur proposition de l'orchestration.

## 2026-12-01 : A1 (calcul de taille) avant A2 (connexion obligatoire)
- Décision : corriger d'abord le calcul de taille en boucle.
- Pourquoi : correction minuscule et peu risquée, qui valide le circuit de mise en ligne avant la tâche A2, plus délicate car elle touche à la lecture. Elle retire aussi la possibilité de saturer le NAS depuis l'extérieur.
- Prise par : orchestration.

## 2026-12-01 : taille du dossier transcodé
- Décision : un seul calcul à la fois, à la priorité la plus basse, au plus toutes les 12 heures, résultat conservé dans un petit fichier. L'affichage peut donc avoir jusqu'à 12 heures de retard.
- Pourquoi : avec des millions de fichiers, le calcul dure plusieurs minutes et ne doit jamais gêner la lecture.
- Prise par : orchestration.

## 2026-12-01 : pas de retranscodage de l'existant
- Décision : les nouveaux réglages de transcodage ne s'appliquent qu'aux nouveaux films. Le lecteur doit lire l'ancien et le nouveau format.
- Pourquoi : refaire la bibliothèque prendrait des semaines sur ce NAS.
- Prise par : Lionel, sur proposition de l'orchestration.

## 2026-12-01 : règles de production
- Décision : travail sur branche, fusion sur `main` par Lionel seulement, aux heures creuses, version en service notée avant.
- Pourquoi : toute fusion sur `main` est en production en 5 minutes.
- Prise par : orchestration.

## 2026-12-01 : identité visuelle de l'admin et du front
- Décision : l'admin et le front de LEON suivent l'identité graphique Pixel Poule (compétence `brand-pixel-poule`).
- Pourquoi : cohérence avec la marque, et fin de la palette actuelle de l'admin (87 couleurs, accents vert, bleu, orange, violet).
- Prise par : Lionel.

## 2026-12-01 : circuit de livraison
- Décision : chaque tâche est livrée par une pull request depuis une branche à part. Les tests automatiques tournent dessus, Lionel fusionne lui-même. Chaque tâche commence par enregistrer les fichiers de suivi en attente.
- Pourquoi : rien n'arrive en production sans tests verts, et le dossier de travail ne reste jamais dans un état intermédiaire.
- Prise par : orchestration.

## 2026-12-01 : vérification de la connexion (tâche A2)
- Décision : la connexion est vérifiée auprès de Supabase une fois, puis gardée en mémoire 5 minutes. Pour la lecture des vidéos, une connexion vérifiée reste valable 4 heures.
- Pourquoi : sans mémoire, chaque morceau de vidéo déclencherait un appel extérieur (environ un par seconde et par spectateur). Les 4 heures évitent qu'un film soit coupé si la connexion expire en cours de route. Contrepartie acceptée : un accès retiré peut rester actif jusqu'à 4 heures pour la lecture.
- Prise par : orchestration, à confirmer par Lionel.

## 2026-12-01 : ajout des utilisateurs
- Décision : l'inscription publique est fermée. Les nouveaux utilisateurs sont invités depuis l'admin de LEON (invitation par courriel, la personne choisit son mot de passe), pas depuis Supabase.
- Pourquoi : Lionel veut un moyen simple et sûr, au même endroit que le reste de la gestion.
- Prise par : Lionel.

## 2026-12-01 : chiffrement
- Décision : « Toujours utiliser HTTPS » activé dans Cloudflare.
- Pourquoi : le site répondait aussi en http, un mot de passe pouvait circuler en clair.
- Prise par : Lionel, sur recommandation de l'orchestration.

## 2026-12-01 : automatisation du circuit
- Décision : après A2, automatiser la fusion quand les tests sont verts, limiter la mise à jour de LEON à la nuit, ajouter un contrôle automatique après chaque mise en ligne, et laisser la session remettre le dossier à jour. Lionel garde un clic de validation sur les changements sensibles (connexion, données).
- Pourquoi : trop d'étapes manuelles pour Lionel, et le circuit a fait ses preuves.
- Prise par : Lionel, sur proposition de l'orchestration.

## 2026-12-01 : comptes de test
- Décision : deux comptes dédiés aux tests automatiques, `e2e-user@leon.direct` (simple utilisateur) et `e2e-admin@leon.direct` (administrateur dans les tests seulement, jamais dans la liste des administrateurs de la production). Mots de passe aléatoires, conservés uniquement dans les secrets GitHub et dans le fichier local `.env.test`.
- Pourquoi : l'ancien compte unique `test@test.com` était administrateur sur la production et empêchait de tester le refus d'accès d'un non-administrateur.
- Prise par : orchestration, compte supprimé par Lionel.

## 2026-12-01 : mise à jour de LEON quand personne ne regarde
- Décision : plutôt qu'une mise à jour à heure fixe la nuit, Watchtower interroge LEON avant chaque mise à jour et la reporte de 5 minutes en 5 minutes tant qu'une lecture est en cours. Un transcodage en cours ne bloque pas la mise à jour.
- Pourquoi : aucun spectateur coupé, sans attendre la nuit pour voir une correction en ligne. Bloquer sur les transcodages, qui durent des heures, empêcherait toute mise à jour.
- Prise par : orchestration.

## 2026-12-01 : qui fusionne
- Décision : la session fusionne elle-même quand les tests sont verts, sauf pour les changements sensibles où Lionel garde le clic après relecture de l'orchestration.
- Pourquoi : pas besoin de réglage GitHub particulier, et le garde-fou humain reste là où une erreur toucherait tout le monde.
- Prise par : Lionel, sur proposition de l'orchestration.

## 2026-12-01 : détails de la mise à jour quand personne ne regarde (AUTO-1)
- Décision : LEON se déclare « occupé » pendant 3 minutes après le dernier morceau ou flux vidéo servi à un utilisateur connecté (lecture normale, lecture directe et changement de piste audio). Le test de santé public n'ajoute que la version et ce oui/non, rien sur les personnes ni sur les films. Si LEON ne répond pas, la mise à jour passe.
- Pourquoi : 3 minutes couvrent largement l'écart entre deux morceaux, sans bloquer longtemps après la fin d'un film. Une application en panne doit pouvoir être réparée par une mise à jour.
- Constat : Watchtower 1.7.1 reporte la mise à jour pour tout code de sortie non nul du script (et s'il dépasse son délai), pas seulement pour le code 75, contrairement à sa documentation. Le script est donc écrit pour ne jamais sortir autrement que par 0 ou 75.
- Prise par : session B.

## 2026-12-01 : contrôle automatique après chaque mise en ligne (AUTO-2)
- Décision : après chaque déploiement, GitHub attend jusqu'à 45 minutes que LEON annonce la nouvelle version, puis vérifie la production avec le compte de test : santé, refus d'un inconnu, page de connexion, connexion, catalogue, début de lecture d'un film (trois films essayés au plus, parmi les plus récents). Si la mise à jour est différée parce que quelqu'un regarde, le contrôle se termine en succès avec un avertissement et ne teste pas l'ancienne version. Un nouveau déploiement annule l'attente du précédent.
- Pourquoi : savoir en quelques minutes, sans y penser, si une mise en ligne a cassé la connexion, le catalogue ou la lecture. En cas d'échec, GitHub envoie son courriel habituel.
- Contreparties : les journaux ne montrent ni titre ni chemin (identifiants tronqués). Le contrôle lit le début d'un film, donc LEON se déclare « occupé » pendant 3 minutes après lui.
- Prise par : session B.

## 2026-12-01 : une position de lecture par titre et par personne
- Décision : retrait immédiat, directement dans la base de production, de la contrainte qui limitait chaque titre à une seule position tous utilisateurs confondus.
- Pourquoi : seul le premier spectateur d'un titre avait sa reprise de lecture enregistrée. Le retrait répare le défaut sans redémarrage ni perte de données, et le code en place n'en dépend pas.
- Prise par : Lionel (accord explicite), exécutée par l'orchestration.

## 2026-12-01 : la position de lecture devient strictement personnelle (REPRISE)
- Décision : les routes de position et de liste « en cours » prennent toujours l'utilisateur de la connexion ; un identifiant envoyé par le navigateur est ignoré. Ces routes lisent et écrivent avec la clé de service, le filtre par utilisateur étant imposé dans le code. Les règles d'accès de la table sont réduites à une seule : chacun n'atteint que ses propres lignes.
- Pourquoi : un utilisateur connecté pouvait lire, écraser ou supprimer la position d'un autre, et la table était ouverte à tous, même sans connexion. La clé de service est le choix le plus simple : c'est déjà celui des favoris et des demandes de médias.
- Ordre imposé : déployer le code d'abord, appliquer la migration des règles d'accès ensuite. Dans l'autre ordre, la reprise de lecture cesserait de fonctionner.
- Prise par : orchestration (cadrage), session B (choix de la clé de service).

## 2026-12-01 : accès aux positions de lecture
- Décision : règles publiques supprimées, une seule règle propriétaire.
- Pourquoi : n'importe qui pouvait lire, créer, modifier et supprimer les positions de tous sans compte.
- Prise par : Lionel (accord explicite), exécutée par l'orchestration.

## 2026-12-01 : rangée « Continuer le visionnage »
- Décision : un clic sur la jaquette reprend directement l'épisode ou le film à la position enregistrée ; un bouton i ouvre la fiche.
- Pourquoi : une rangée qui s'appelle Continuer doit continuer, aujourd'hui il faut deux clics et retrouver le bon épisode.
- Prise par : Lionel.

## 2026-12-01 : CONTINUER traitée comme changement sensible
- Décision : la session C ne fusionne pas CONTINUER elle-même. L'orchestration relit, Lionel fusionne et teste.
- Pourquoi : la tâche touche au lancement du lecteur, et les tests de bout en bout du lecteur ne tournent pas sur GitHub.
- Prise par : orchestration.

## 2026-12-01 : accès de l'orchestration aux systèmes
- Décision : pas d'accès administrateur de l'orchestration au NAS. Lionel colle les commandes fournies et rapporte le résultat. Supabase est accessible par connecteur, mais chaque écriture en production demande son accord explicite. L'orchestration ne lance aucune commande Git d'écriture depuis la liaison et ne modifie plus les fichiers de suivi pendant qu'une session travaille.
- Pourquoi : une clé sans mot de passe sur une machine en production ne vaut pas quelques copier-coller, et les écritures de l'orchestration dans le dépôt ont bloqué Git deux fois dans la journée.
- Prise par : Lionel pour le NAS et Supabase, orchestration pour Git.

## 2026-12-01 : le créneau de mise en ligne n'est plus une question
- Décision : plus de créneau à choisir. LEON se met à jour dès que personne ne regarde.
- Pourquoi : la mise à jour quand personne ne regarde (AUTO-1) et le contrôle après mise en ligne (AUTO-2) remplacent la mise en ligne aux heures creuses.
- Prise par : orchestration, constat partagé avec Lionel.

## 2026-12-01 : les étapes portent des noms
- Décision : les étapes B à F du plan s'appellent désormais LECTURE, TRANSCODAGE, MÉNAGE, ADMIN et FRONT, et A3 devient INVITATIONS.
- Pourquoi : éviter la confusion avec les lettres des sessions Claude Code (A, B, C).
- Prise par : orchestration.

## 2026-12-01 : bouton de jaquette sans inset
- Décision : la zone cliquable de la jaquette est dimensionnée sans la propriété `inset`.
- Pourquoi : les navigateurs des télés Samsung d'avant 2023 ne la connaissent pas, la jaquette n'y serait plus cliquable. Non vérifié sur une vraie télé.
- Prise par : orchestration.

## 2026-12-01 : TESTS-RAPIDES avant INVITATIONS
- Décision : accélérer les tests de bout en bout avant de continuer le plan.
- Pourquoi : dix minutes d'attente à chaque envoi freinent tout le reste.
- Prise par : Lionel.

## 2026-12-01 : envoi des courriels par Resend
- Décision : les courriels de connexion (mot de passe oublié, invitations) partent par Resend, au nom de LEON.
- Pourquoi : le service d'envoi intégré de Supabase n'écrit qu'aux membres de l'équipe du projet, une invitation à un proche serait refusée.
- Écartée : l'option sans service d'envoi (lien copié à la main), qui ne permet pas de mot de passe oublié autonome.
- Prise par : Lionel.

## 2026-12-01 : liens de courriel vers leon.direct, consommés à la validation
- Décision : les liens des courriels mènent à une page de leon.direct, avec un jeton à usage unique dans l'adresse. Le jeton n'est vérifié qu'au moment où la personne valide le formulaire de mot de passe, côté serveur, jamais au simple chargement de la page. La demande de « Mot de passe oublié » passe par une route serveur, sans le flux PKCE du navigateur.
- Pourquoi : les messageries qui visitent les liens pour les contrôler ne doivent pas consommer le jeton avant la personne, et le lien doit fonctionner sur un autre appareil que celui qui a fait la demande.
- Prise par : orchestration.

## 2026-12-02 : changer son mot de passe ne déconnecte pas les autres appareils
- Décision : quand une personne choisit un nouveau mot de passe, ses autres appareils restent connectés.
- Pourquoi : chaque oubli obligerait sinon à se reconnecter sur la télé.
- Prise par : orchestration, Lionel informé.

## 2026-12-02 : périmètre d'INVITATIONS-2
- Décision : inviter, afficher l'état, renvoyer. L'annulation d'une invitation est reportée à ADMIN.
- Pourquoi : annuler une invitation revient à supprimer un compte, ce qui demande plus de précautions qu'un simple envoi.
- Prise par : orchestration.

## 2026-12-01 : reprise d'un épisode depuis « Continuer le visionnage »
- Décision : la reprise directe d'un épisode passe par la fiche de la série existante, qui reçoit l'épisode à lancer et sert seulement d'hôte au lecteur. Le lecteur n'est pas modifié. Si l'épisode est introuvable, la fiche de la série s'affiche.
- Pourquoi : aucune logique d'épisode suivant n'est dupliquée, et la reprise à la bonne seconde garde le chemin déjà éprouvé en production.
- Prise par : session C.

## 2026-12-01 : fonctionnement des tests de bout en bout sur GitHub
- Décision : sur GitHub, les tests tournent sur une version construite de LEON (et non en mode développement), trois à la fois, avec le navigateur de test gardé en cache. Le groupe « user » reste à un test à la fois. Un nouvel envoi sur une pull request annule le passage précédent, jamais sur `main`. Le mode développement est conservé en local.
- Pourquoi : passer de 7 à 13 minutes par envoi à 3 min 30 environ, sans retirer ni assouplir aucun test. Le groupe « user » est ralenti plutôt que de masquer un test de recherche fragile.
- Prise par : session D.

## 2026-12-02 : INVITATIONS découpée en trois tâches
- Décision : INVITATIONS-0 (réglage de l'envoi des courriels, sans code), INVITATIONS-1 (choix du mot de passe et mot de passe oublié), INVITATIONS-2 (inviter depuis l'admin).
- Pourquoi : la tâche d'origine contenait quatre livrables et dépendait d'un service d'envoi qui n'existait pas. Chaque morceau a pu être essayé seul en production.
- Prise par : orchestration.

## 2026-12-02 : expéditeur et protection des courriels de LEON
- Décision : les courriels partent de `ne-pas-repondre@leon.direct`, au nom de « LEON ». Une ligne DMARC (`p=none`) est ajoutée au domaine. La clé Resend utilisée par Supabase est limitée à l'envoi et au domaine leon.direct.
- Pourquoi : personne ne lit de boîte à cette adresse, la ligne DMARC est attendue par les messageries, et une clé limitée ne peut servir à rien d'autre si elle fuit.
- Prise par : orchestration, réglages faits par Lionel.

## 2026-12-02 : détails du parcours « mot de passe »
- Décision : pages aux adresses françaises `/mot-de-passe-oublie` et `/choisir-mot-de-passe`. Mot de passe de 8 caractères au moins. Le mot de passe est contrôlé avant le jeton, pour qu'une faute de frappe ne brûle pas le lien. Le jeton est retiré de la barre d'adresse dès l'affichage. Choisir le même mot de passe qu'avant compte comme un succès. Les pages publiques sont reconnues par leur adresse exacte, et non plus par leur début.
- Pourquoi : un parcours qui pardonne les erreurs courantes sans rien céder sur la sécurité.
- Prise par : session E, cadrage de l'orchestration.

## 2026-12-02 : limites d'envoi
- Décision : 5 demandes de « Mot de passe oublié » et 10 essais de validation par quart d'heure et par connexion ; 10 invitations par quart d'heure et par administrateur. Limites tenues en mémoire.
- Pourquoi : personne ne doit pouvoir bombarder un proche de courriels depuis LEON. Une seule instance de LEON tourne, la mémoire suffit. Contrepartie : les compteurs repartent de zéro à chaque redémarrage.
- Prise par : sessions E et F.

## 2026-12-02 : aucune adresse courriel ni jeton dans les journaux
- Décision : les journaux de LEON n'écrivent jamais d'adresse courriel (un identifiant de compte à la place), ni de jeton de lien. Le jeton est aussi retiré de tout ce qui part vers Sentry.
- Pourquoi : un journal ou un outil de suivi d'erreurs ne doit pas permettre de retrouver qui utilise LEON ni de réutiliser un lien.
- Prise par : orchestration, mise en œuvre par les sessions E et F.

## 2026-12-02 : renvoi d'une invitation par identifiant de compte
- Décision : « Renvoyer l'invitation » transmet l'identifiant du compte. L'adresse est relue sur le compte, jamais reçue du navigateur. Inviter une adresse déjà invitée mais pas encore activée renvoie simplement un nouveau lien. Un compte déjà actif ne reçoit rien.
- Pourquoi : le bouton ne peut pas être détourné pour écrire à une autre adresse.
- Prise par : session F.

## 2026-12-02 : liens de courriel valables 24 heures
- Décision : les liens d'invitation et de mot de passe oublié sont valables 24 heures (réglage Supabase « Email OTP Expiration » à 86400), au lieu d'une heure.
- Pourquoi : un proche peut lire son courriel le lendemain. Contrepartie acceptée : les liens de mot de passe oublié vivent aussi 24 heures, et Supabase peut afficher un avertissement de sécurité.
- Écartée : garder une heure et compter sur « Renvoyer l'invitation ».
- Prise par : Lionel.

## 2026-12-02 : suppression d'un compte
- Décision : en attendant ADMIN, un compte se supprime dans Supabase. La suppression depuis l'admin de LEON est reportée à ADMIN, où il faudra traiter le cas d'une personne qui a fait des demandes de médias (la suppression est alors refusée par la base).
- Pourquoi : supprimer un compte est définitif et emporte ses données ; cela mérite une tâche à part.
- Prise par : orchestration, Lionel informé.

## 2026-12-02 : LECTURE découpée en quatre tâches
- Décision : LECTURE-1 (servir les morceaux sans travail inutile), LECTURE-2 (réglages du lecteur pour des fichiers déjà prêts), LECTURE-3 (connexion expirée), LECTURE-4 (défauts de la rangée « Continuer le visionnage »), dans cet ordre. Les trois premières sont des changements sensibles : l'orchestration relit, Lionel fusionne.
- Pourquoi : quatre livrables distincts, chacun essayable seul en production. LECTURE-1 passe en premier parce qu'elle est invisible pour les utilisateurs et la moins risquée.
- Prise par : Lionel, sur proposition de l'orchestration.

## 2026-12-02 : nom des morceaux contrôlé, vidéo étiquetée « privée »
- Décision : la route qui sert la vidéo n'accepte qu'un nom de morceau simple (lettres, chiffres, tirets, terminé par `.ts`, sans dossier). Les morceaux et les listes de lecture sont étiquetés « privés » pour les caches, au lieu de « publics ».
- Pourquoi : sans ce contrôle, une personne connectée pouvait demander un autre fichier du conteneur. Un contenu qui exige une connexion ne doit pas être présenté comme public à un cache intermédiaire.
- Prise par : orchestration.

## 2026-12-02 : un morceau manquant garde sa réponse actuelle jusqu'à LECTURE-2
- Décision : LECTURE-1 ne change pas la réponse du serveur pour un morceau manquant. Elle sera revue avec les réglages du lecteur.
- Pourquoi : la réponse du serveur et la patience du lecteur vont ensemble, les changer séparément risquerait de couper des lectures.
- Prise par : orchestration.

## 2026-12-02 : les écrans de l'admin hors de LECTURE-3
- Décision : le traitement d'une connexion expirée couvre le catalogue, les rangées, le lecteur et les positions de lecture. Les écrans de l'admin seront repris dans ADMIN.
- Pourquoi : l'admin sera refaite, et elle n'est utilisée que par Lionel.
- Prise par : orchestration.

## 2026-12-02 : service des morceaux de vidéo (LECTURE-1)
- Décision : le dossier transcodé d'un film est gardé en mémoire 10 minutes (200 films au plus, oublié dès qu'un morceau manque). Un morceau est lu et envoyé par blocs de 256 Ko, à la demande du lecteur, sans être chargé en entier en mémoire. Le fichier d'origine n'est plus consulté pendant la lecture.
- Conséquence acceptée : un film dont le fichier d'origine a disparu, mais dont la version transcodée existe, reste lisible (avant, il était refusé).
- Pourquoi : un film représente environ 10 000 demandes de morceaux. Chacune coûtait plusieurs vérifications sur disque et trois lignes de journal.
- Prise par : session G, cadrage de l'orchestration.

## 2026-12-02 : suppression des positions de films restées en fin de lecture
- Décision : suppression, directement dans la base de production, des 57 positions de films situées à 94 % ou plus de la durée, tous comptes confondus. Les épisodes (24 positions dans le même cas) ne sont pas touchés pour l'instant.
- Pourquoi : ces films redémarraient presque à la fin et restaient dans « Continuer le visionnage ». Pour les épisodes, il faut d'abord vérifier que l'épisode suivant ne s'appuie pas sur ces positions.
- Prise par : Lionel (accord explicite), exécutée par l'orchestration.

## 2026-12-02 : FIN-DE-LECTURE passe devant LECTURE-2
- Décision : corriger la fin de lecture avant les réglages du lecteur. Changement sensible : l'orchestration relit, Lionel fusionne.
- Pourquoi : tant que la cause n'est pas corrigée, chaque film regardé jusqu'au bout recrée une position juste sous 95 %, pour tous les utilisateurs.
- Prise par : Lionel, sur proposition de l'orchestration.

## 2026-12-02 : ACCENTS passe après FIN-DE-LECTURE et avant LECTURE-2
- Décision : corriger les films à nom de fichier accentué « décomposé » (34 films, 14 épisodes, très probablement illisibles depuis février 2026) juste après la fin de lecture, avant les réglages du lecteur.
- Pourquoi : des films entiers sont inaccessibles pour tous les utilisateurs, c'est plus gênant que des réglages.
- Prise par : Lionel, sur recommandation de l'orchestration.

## 2026-12-02 : fin de lecture annoncée au serveur (FIN-DE-LECTURE)
- Décision : au-delà de 95 % de la durée, le lecteur annonce une fois la fin au serveur, qui inscrit l'historique et retire la position. Les deux routes d'enregistrement appliquent la même règle. Une seule ligne d'historique par visionnage, même si la personne revient en arrière puis repasse le seuil. Un média n'est déclaré terminé qu'après avoir été vu sous le seuil, pour ne pas confondre avec le temps de l'épisode précédent.
- Conséquence acceptée : une vidéo de moins de 30 secondes regardée jusqu'au bout reçoit maintenant une ligne d'historique.
- Pourquoi : la position restait figée juste sous 95 %, et le film redémarrait presque à la fin.
- Prise par : session H, cadrage de l'orchestration.

## 2026-12-02 : suppression des positions d'épisodes restées en fin de lecture
- Décision : suppression, directement dans la base de production, des 24 positions d'épisodes situées à 94 % ou plus de la durée.
- Pourquoi : même défaut que pour les films. La session H a vérifié que ni la rangée « Continuer le visionnage » ni l'épisode suivant ne s'appuient dessus.
- Prise par : Lionel (accord explicite), exécutée par l'orchestration.

## 2026-12-02 : ACCENTS ne renomme rien
- Décision : LEON s'adapte aux noms de fichiers tels qu'ils sont sur le NAS, en cherchant sous les deux écritures possibles d'un accent. Aucun fichier ni dossier n'est renommé, la base n'est pas modifiée.
- Pourquoi : renommer 48 fichiers et leurs dossiers transcodés sur une machine en production est plus risqué qu'une recherche tolérante, et le défaut reviendrait au prochain film copié depuis un Mac.
- Prise par : orchestration.

## 2026-12-02 : recherche des fichiers sous les deux écritures d'un accent (ACCENTS)
- Décision : le contrôle des chemins n'impose plus d'écriture. Il essaie le chemin tel que reçu, puis les deux écritures, et retient celle qui existe sur le disque. La recherche du dossier transcodé fait de même, dans une seule fonction partagée. Chaque écriture essayée passe les mêmes contrôles de sécurité. La route vidéo garde le chemin tel que reçu et ne touche pas au disque pour le valider.
- Pourquoi : le 5 février 2026, une écriture avait été imposée à la place de l'autre, ce qui avait réparé certains films et cassé les autres.
- Prise par : session I, cadrage de l'orchestration.

## 2026-12-02 : les tests unitaires tournent sur GitHub
- Décision : les tests unitaires sont lancés sur chaque pull request, avant les tests de bout en bout.
- Pourquoi : ils ne tournaient qu'en local. Or un Mac ne distingue pas les deux écritures d'un accent : certains tests ne prouvent quelque chose que sous Linux.
- Prise par : session I, acceptée par l'orchestration.

## 2026-12-02 : LECTURE-2 resserrée, la durée devient LECTURE-2B
- Décision : LECTURE-2 ne traite que le comportement du lecteur face aux erreurs et ses réglages. La durée du film sans analyse du fichier d'origine devient LECTURE-2B.
- Pourquoi : ce sont deux livrables distincts, à essayer séparément sur ordinateur et sur télé.
- Prise par : orchestration.

## 2026-12-02 : erreurs définitives et erreurs passagères du lecteur
- Décision : un morceau absent du disque reçoit la réponse « introuvable », et le lecteur s'arrête vite avec un message clair au lieu d'insister deux à trois minutes. Une coupure de réseau ou une réponse d'indisponibilité passagère (redémarrage de LEON) est retentée avec patience, pendant une minute environ.
- Pourquoi : les films sont tous prêts à l'avance, un morceau absent ne viendra jamais. En revanche une mise à jour de LEON ou un Wi-Fi capricieux ne doivent pas couper un film.
- Prise par : orchestration.

## 2026-12-02 : valeurs retenues pour les erreurs du lecteur (LECTURE-2)
- Décision : erreur définitive (fichier introuvable, demande refusée, session expirée) : deux essais à une seconde d'écart, puis message. Erreur passagère (pas de réponse, délai dépassé, indisponibilité du serveur, erreur interne du serveur) : attentes de 1, 2, 3, 5, 8 puis 10 secondes, sans nouvel essai au-delà de 60 secondes. La bibliothèque de lecture ne réessaie plus rien elle-même : une seule logique décide, dans une fonction testée. Une série d'échecs ne prend fin que lorsqu'un chargement du même type réussit. Les erreurs de décodage sont bornées (deux tentatives, un redémarrage à la position, puis message). Attente du premier octet ramenée de 30 à 15 secondes.
- Pourquoi : deux mécanismes de nouvel essai empilés rendaient le comportement imprévisible et pouvaient tourner sans fin.
- Prise par : session J, cadrage et acceptation de l'orchestration.

## 2026-12-02 : la durée d'un film vient de sa liste de lecture (LECTURE-2B)
- Décision : pour un film pré-transcodé, le lecteur prend la durée dans la liste de lecture et ne demande plus l'analyse du fichier d'origine. Pour un transcodage incomplet, la durée affichée devient donc celle de la partie réellement lisible.
- Pourquoi : l'analyse sollicite le NAS à chaque lancement pour une information déjà disponible, et la durée lisible est la seule utile au spectateur.
- Prise par : orchestration.

## 2026-12-02 : LECTURE-3 découpée en deux
- Décision : LECTURE-3A traite le côté serveur (renouvellement de la connexion au chargement d'une page, refus net des routes d'administration sans connexion). LECTURE-3B traite le côté navigateur (réaction à un refus, retour à la page quittée).
- Pourquoi : la partie serveur touche à la connexion de tout le monde et doit pouvoir être relue, essayée et annulée seule. Elle est aussi la cause possible du défaut, à vérifier avant de bâtir le reste.
- Prise par : orchestration.

## 2026-12-02 : renouvellement de la connexion par le serveur (LECTURE-3A)
- Décision : la correction du renvoi de la connexion renouvelée est gardée bien que le défaut ne se déclenche probablement chez personne aujourd'hui (les connexions tiennent en un seul fragment, avec 700 caractères de marge). Quand un renouvellement échoue, le serveur ne touche pas aux témoins de connexion du navigateur. Une route d'administration appelée sans connexion reçoit un refus net au lieu d'une redirection.
- Pourquoi : le défaut est démontré et se déclencherait dès qu'une connexion grossirait un peu. Effacer la connexion sur un échec passager de Supabase aurait déconnecté des appareils pour une panne brève.
- Prise par : session L, acceptée par l'orchestration.

## 2026-12-02 : pas de fusion sans tests GitHub verts
- Décision : la pull request n° 17 attend que les tests GitHub aient tourné, malgré des tests locaux tous verts.
- Pourquoi : c'est la règle du circuit de livraison, et cette tâche touche à la connexion de tout le monde. La mise en ligne dépend de toute façon du même service.
- Prise par : orchestration.

## 2026-12-02 : réaction du navigateur à une connexion expirée (LECTURE-3B)
- Décision : toutes les demandes des écrans (hors admin) vers LEON passent par un seul point. Sur un refus pour connexion expirée : un renouvellement, partagé entre les demandes refusées au même moment, un second essai, puis en dernier recours la page de connexion avec retour à la page quittée. Si le service de connexion est injoignable, personne n'est envoyé à la page de connexion. Un onglet n'y est pas renvoyé deux fois en cinq minutes. La page de connexion ne suit qu'une adresse interne à LEON.
- Pourquoi : aucun écran ne réagissait à ce refus, d'où le catalogue vide jusqu'au rechargement. Éjecter quelqu'un en plein film pour une panne passagère de Supabase serait pire que le défaut. Une adresse de retour libre permettrait d'envoyer un utilisateur sur un autre site après sa connexion.
- Prise par : session M, cadrage et acceptation de l'orchestration.

## 2026-12-02 : une déconnexion volontaire met le mécanisme de renouvellement en retrait
- Décision : quand la connexion est fermée volontairement (bouton « Déconnexion », dans cet onglet ou un autre), les refus du serveur ne déclenchent plus ni renouvellement ni envoi vers la page de connexion, jusqu'à la connexion suivante. La déconnexion mène à la page de connexion sans adresse de retour.
- Pourquoi : le mécanisme de LECTURE-3B prenait le refus qui suit une déconnexion pour une connexion expirée, et entrait en course avec la déconnexion elle-même. Trouvé par les tests automatiques sur `main` juste après la fusion.
- Prise par : session M, cadrage et acceptation de l'orchestration.

## 2026-12-02 : LECTURE-4 traitée comme changement sensible, LECTURE-5 ajoutée
- Décision : LECTURE-4 (reprise d'un épisode depuis « Continuer le visionnage ») n'est pas fusionnée par la session : l'orchestration relit, Lionel fusionne. La fiche d'une série qui propose le mauvais épisode devient une tâche à part, LECTURE-5.
- Pourquoi : elle touche au lancement du lecteur, dont les tests ne tournent pas sur GitHub, comme CONTINUER avant elle. Et la journée a montré qu'un test peut passer par chance sur une pull request. La fiche de série est un autre livrable.
- Prise par : orchestration.

## 2026-12-02 : un échec de test « deux fois de suite » se diagnostique, il ne se relance pas
- Décision : quand un test échoue à l'essai et au nouvel essai, on cherche la cause avant de le classer comme caprice, même si le passage suivant est vert.
- Pourquoi : les deux cas du jour étaient de vrais défauts. La déconnexion qui partait avec une adresse de retour, et la page d'erreur à l'ouverture d'un film pendant le chargement de la bande-annonce, un défaut ancien que personne n'avait relié à sa cause.
- Prise par : orchestration.

## 2026-12-02 : épisode proposé par la fiche d'une série (LECTURE-5)
- Décision : la fiche suit l'activité la plus récente de la personne sur la série. Un épisode en cours est proposé à la reprise. Après un épisode terminé, c'est le suivant qui est proposé. Sans activité connue, le premier épisode. Les épisodes terminés sont lus dans l'historique des visionnages, qui n'est rempli que depuis le 2026-12-02 : rien n'est deviné pour ce qui a été vu avant.
- Pourquoi : la fiche proposait toujours le tout premier épisode. Reprendre un épisode réellement en cours n'invente rien, alors que deviner l'avancement d'une série vue avant le 2 décembre pourrait tomber faux.
- Prise par : orchestration, sur la base de la recommandation présentée à Lionel (il a demandé de lancer la tâche sans objecter).

## 2026-12-02 : TRANSCODAGE découpé en une sonde et cinq tâches
- Décision : d'abord une SONDE sur le NAS (une commande collée par Lionel, rien de modifié), puis TRANSCODAGE-1 (suspendre la conversion quand quelqu'un regarde), TRANSCODAGE-2 (morceaux de 6 secondes), TRANSCODAGE-3 (plafond 1080p et débit maîtrisé), TRANSCODAGE-4 (décodage HEVC par la puce graphique) et TRANSCODAGE-5 (couleurs HDR). Les trois dernières attendent les résultats de la sonde. Tout ne s'applique qu'aux nouveaux films.
- Pourquoi : un essai de décodage par la puce a déjà été annulé en août 2026 sans mesure conservée. Les choix de qualité et de débit engagent de la place sur un volume plein à 83 %, ils doivent s'appuyer sur des chiffres. Lionel ajoute aussi du 4K et du HDR, et la lecture saccade parfois pendant une conversion.
- Prise par : Lionel, sur proposition de l'orchestration.

## 2026-12-02 : suspension de la conversion pendant la lecture (TRANSCODAGE-1)
- Décision : tant que quelqu'un regarde, le processus de conversion est gelé puis relâché, au lieu d'être tué. Aucune conversion ne démarre pendant une lecture. L'état « quelqu'un regarde » est celui qui retarde déjà les mises à jour du conteneur (trois minutes après le dernier morceau servi), contrôlé toutes les 2 secondes. Une conversion interrompue volontairement n'est plus comptée comme un échec.
- Pourquoi : la lecture saccade parfois quand une conversion tourne, et tuer la conversion faisait perdre des heures de travail sur un gros film.
- Prise par : session P, cadrage et acceptation de l'orchestration.

## 2026-12-02 : les choix de TRANSCODAGE-3 à 5 attendent la sonde du pilote complet
- Décision : avant de fixer le plafond 1080p, la qualité et le traitement du HDR, vérifier dans un conteneur temporaire si le pilote Intel complet apporte à la puce le redimensionnement, la conversion HDR et d'autres modes de débit.
- Pourquoi : avec le pilote libre installé aujourd'hui, la puce ne sait que décoder et encoder à qualité fixe. Tout le reste retomberait sur un processeur faible. La réponse change la conception des trois tâches.
- Prise par : orchestration.

## 2026-12-02 : pilote complet de la puce graphique, plafond 1080p, HDR par le processeur
- Décision : 1. LEON installera le pilote Intel complet (`intel-media-va-driver-non-free`, gratuit, en partie non libre) à la place du pilote libre. 2. Les nouveaux films 4K seront convertis en 1080p : plus de 4K dans LEON. 3. Les nouveaux films HDR auront leurs couleurs converties, même si cette conversion est lente.
- Pourquoi : la quatrième sonde montre qu'avec le pilote complet la puce décode, réduit l'image et encode environ quatre fois plus vite que la méthode actuelle (3,75 contre 0,83 sur un film 4K). Un film 4K de 2 heures passe d'environ 14 Go à 4,5 Go en 1080p, sur un volume plein à 83 %, et se lit plus facilement à distance. Sans conversion, un film HDR sort avec des couleurs ternes ; les films HDR sont rares et la conversion se suspend désormais quand quelqu'un regarde.
- Limites connues : la conversion HDR par la puce seule a échoué à la sonde ; par le processeur elle tourne à 0,45 fois la vitesse réelle. Les films existants ne sont pas reconvertis.
- Prise par : Lionel, sur recommandation de l'orchestration.

## 2026-12-02 : une cinquième sonde avant de changer le pilote
- Décision : avant de confier la tâche PILOTE à une session, essayer dans le conteneur temporaire les réglages exacts de LEON avec le pilote complet, sur un film H.264 1080p et un film HEVC 1080p, et relever le mode de débit que l'encodeur choisit.
- Pourquoi : les sondes n'ont porté que sur des films 4K. Le cas le plus courant (film H.264 1080p) n'a jamais tourné avec le pilote complet, et ce pilote peut faire changer de lui-même le mode de qualité de l'encodeur. Une session ne peut pas l'essayer, elle n'a pas la puce.
- Prise par : orchestration.

## 2026-12-02 : la tâche PILOTE change le pilote et fige les réglages actuels de l'encodeur
- Décision : la tâche PILOTE installe le pilote complet et inscrit explicitement dans les réglages de l'encodeur le mode « qualité fixe » et l'encodeur « basse consommation » (`-rc_mode CQP -low_power 1`), qui sont ceux que le pilote libre imposait. Les réglages de débit plafonné (`-maxrate`, `-bufsize`), ignorés depuis toujours, sont retirés. Le changement d'encodeur et de mode de débit est renvoyé à TRANSCODAGE-3.
- Pourquoi : la cinquième sonde montre qu'avec le pilote complet et les réglages laissés tels quels, FFmpeg passe de lui-même à un autre mode (ICQ) et à l'encodeur complet. Le chiffre de qualité 25 n'y a plus le même sens. Un changement de pilote ne doit pas changer le résultat des conversions ordinaires sans que ce soit décidé et mesuré.
- À savoir pour TRANSCODAGE-3 : à qualité fixe 25, l'encodeur complet produit un fichier environ un tiers plus petit que l'encodeur basse consommation, à la même vitesse (1,2 contre 1,8 Mbit/s sur un film H.264 1080p).
- Prise par : orchestration.

## 2026-12-03 : encodeur complet à qualité 25 pour les nouvelles conversions (TRANSCODAGE-3)
- Décision : les nouvelles conversions passent de l'encodeur « basse consommation » à l'encodeur complet de la puce (`-low_power 0`), en gardant la qualité fixe 25. Le plafond 1080p (accepté par Lionel le 2026-12-02) est fait par la puce dans tous les chemins : toute source plus large que 1920 est ramenée à 1920 de large, hauteur proportionnelle.
- Pourquoi : sixième sonde, dans le conteneur de LEON, avec mesure de la ressemblance à la source. Film 1080p : 1,92 Mbit/s et 0,9562 avec l'encodeur actuel, 1,38 Mbit/s et 0,9562 avec l'encodeur complet, soit 28 % de place en moins à qualité égale, sans perte de vitesse. Film 4K ramené à 1920 : 7,26 contre 5,06 Mbit/s, ressemblance égale (0,905 et 0,904). Monter à la qualité 23 n'apporte rien de mesurable. Les chaînes de filtres du plafond fonctionnent pour un film H.264, pour le repli processeur d'un film HEVC et pour un film AV1.
- À surveiller : l'encodeur complet produit des images de type B, que l'encodeur actuel ne produisait pas. C'est un format courant, mais la lecture d'un film converti ainsi doit être essayée sur les appareils (navigateur, téléphone, télé) avant d'en convertir beaucoup.
- Prise par : orchestration (réglages), sur la décision de Lionel pour le plafond.

## 2026-12-03 : morceaux de 6 secondes, image clé toujours toutes les 2 secondes (TRANSCODAGE-2)
- Décision : les nouvelles conversions découpent la vidéo et l'audio en morceaux de 6 secondes au lieu de 2. L'intervalle entre deux images clés reste de 2 secondes : la durée d'un morceau et l'intervalle des images clés deviennent deux réglages distincts.
- Pourquoi : un film compte aujourd'hui environ 10 000 petits fichiers sur des disques durs ; à 6 secondes il en compte trois fois moins, avec trois fois moins de demandes pendant la lecture. Garder une image clé toutes les 2 secondes laisse la taille des fichiers, la qualité et la précision des sauts dans le film telles qu'elles viennent d'être mesurées et validées, au lieu de changer deux choses à la fois. Le lecteur lit les deux formats : les films existants ne sont pas reconvertis.
- Prise par : orchestration (le principe des 6 secondes a été accepté par Lionel avec le découpage du 2026-12-02).

## 2026-12-03 : chantier IMAGES, découpé en trois tâches, avant la fin de TRANSCODAGE
- Décision : Lionel fait passer IMAGES avant le HDR. Découpage : IMAGES-1, alléger la liste des films envoyée au navigateur ; IMAGES-2, tailles des images (fonds en `w1280` au lieu de « original », jaquettes adaptées à l'écran) ; IMAGES-3, ne plus retélécharger la liste quand elle n'a pas changé, et images d'épisodes sans détour par le NAS.
- Pourquoi : mesures du 2026-12-03. La liste des 523 films pèse 7,5 Mo avant compression, dont 6,7 Mo pour la seule distribution (43 personnes par film en moyenne, jusqu'à 395, avec 12 champs chacune), alors que les écrans n'en lisent que les 10 premiers noms. La page des films demande en plus cette liste sans passer par la mémoire du serveur, qui la redemande donc en entier à Supabase à chaque visite. Les fonds « original » pèsent 0,8 à 2,2 Mo contre 85 à 205 Ko en `w1280`. Les jaquettes elles-mêmes (`w500`, 60 à 160 Ko) sont le plus petit poste.
- Prise par : Lionel pour la priorité, orchestration pour le découpage.


## 2026-12-03 : tailles des images TMDB (IMAGES-2)
- Décision : chaque image TMDB est demandée à la taille où elle s'affiche, choisie par le navigateur selon l'écran et sa densité, jamais en « original ». Plafonds : fonds `w1280`, jaquettes `w500`, portraits `w185`, images d'épisodes `w500`. Quand une fiche n'a pas de fond, sa jaquette le remplace et garde le plafond d'une jaquette. Les images viennent directement de TMDB (les images d'épisodes passent toujours par le proxy de LEON, jusqu'à IMAGES-3) et plus aucune ne passe par l'optimiseur d'images du NAS. Les adresses stockées en base ne changent pas : la taille est remplacée à l'affichage.
- Pourquoi : un fond « original » pèse en moyenne 688 Ko contre 130 Ko en `w1280` (mesure sur 8 films). Page des films au premier affichage : moins 35 % sur ordinateur dense, moins 48 % sur téléphone. Ouverture d'une fiche : moins 81 % pour le fond. Les jaquettes restent en `w500` sur écran dense, donc pas moins nettes qu'avant. L'optimiseur du NAS faisait travailler un processeur faible pour des images que TMDB sert déjà à la bonne taille.
- À vérifier : la netteté d'un fond `w1280` sur le plus grand écran de Lionel. Si elle déplaît, une petite tâche peut servir un fond plus grand aux seuls très grands écrans.
- Prise par : session V, cadrage et relecture de l'orchestration.

## 2026-12-03 : RÔLES avant IMAGES-3
- Décision : le texte du rôle sous les photos de la distribution est limité à deux lignes, terminées par « … », avec le texte complet au survol. Petite tâche faite tout de suite, avant IMAGES-3.
- Pourquoi : pour un film à sketches, TMDB donne tous les rôles d'un acteur à la suite, et la fiche affichait une vingtaine de lignes sous une photo. Le défaut est ancien et visible sur toutes les fiches de ce genre ; la correction ne touche que l'affichage.
- Prise par : Lionel, sur recommandation de l'orchestration.

## 2026-12-03 : IMAGES-3 découpée en deux tâches
- Décision : IMAGES-3A, les listes du catalogue (films et séries) ne sont plus retéléchargées quand elles n'ont pas changé (le serveur répond « rien n'a changé », sans contenu), la page des séries passe par la mémoire du serveur, et les paramètres `nocache` et `all` de ces routes sont réservés aux administrateurs. IMAGES-3B, les images d'épisodes et l'affiche du lecteur sont demandées directement à TMDB, sans détour par le NAS.
- Pourquoi : la tâche prévue contenait trois livrables. La page des films recharge la liste (environ 1 Mo) à chaque retour sur l'onglet, et la page des séries contourne la mémoire du serveur à chaque visite. Le détour des images d'épisodes par le NAS a une origine inconnue (peut-être la télé) : il faut la retrouver avant de le retirer, d'où une tâche à part.
- Prise par : orchestration.

## 2026-12-03 : conversion HDR par la puce, par OpenCL (TRANSCODAGE-5)
- Décision : les nouveaux films HDR (transfert PQ) ont leurs couleurs converties par la puce graphique : décodage par la puce, réduction à 1920 de large, conversion des couleurs par OpenCL (`tonemap_opencl`, courbe hable), encodeur complet de la puce. Si ce chemin échoue, repli automatique sur la conversion des couleurs par le processeur. Le pilote OpenCL d'Intel est ajouté au conteneur de LEON.
- Pourquoi : sondes du 2026-12-03 sur Dune 2 (4K HDR). Par la puce : vitesse 0,67 (environ 3 h 30 pour un film de 2 h 20), environ un cœur de processeur occupé sur quatre. Au processeur : 0,48 (environ 4 h 50), processeur presque saturé. À l'œil, sur trois scènes : sans conversion, image grise et délavée ; par la puce, la plus vivante, plus lumineuse au soleil car elle s'adapte à chaque scène ; au processeur, juste mais terne.
- Contreparties : un pilote de plus dans le conteneur, des fichiers un peu plus lourds que par le processeur (environ 1,8 Mbit/s contre 1,1), un ciel parfois un peu jaune. Le HLG et le Dolby Vision sans base HDR10 ne sont pas couverts.
- Prise par : Lionel, sur recommandation de l'orchestration.

## 2026-12-03 : reconversion des films 4K HDR à la fin du plan
- Décision : les huit films 4K HDR déjà dans LEON seront reconvertis (1080p, couleurs converties), par exception à la règle « aucun film existant n'est reconverti », à la fin du plan, après FRONT.
- Pourquoi : ils sont aujourd'hui en 4K, lourds, avec des couleurs grises et délavées. La conversion par la puce est maintenant en place.
- Prise par : Lionel.

## 2026-12-03 : ÉTIQUETTE versée dans MÉNAGE
- Décision : la correction de l'étiquette de qualité (« 4K » annoncé pour un film servi en 1080p) n'est plus une tâche à part. Elle est traitée dans MÉNAGE.
- Pourquoi : l'étiquette ne s'affiche que sur la page `/movie/[id]`, ouverte seulement par un composant que plus rien n'utilise. Elle est par ailleurs devinée d'après le nom ou la taille du fichier (en base : 322 films « 720p », 101 « 480p », 94 « 1080p », 6 « 4K »). Aucun utilisateur ne la voit.
- Prise par : orchestration.

## 2026-12-03 : MÉNAGE, accord de principe et deux exclusions
- Décision : Lionel donne son accord de principe au ménage du code et du NAS. Deux points en sont retirés : la police servie par LEON lui-même passe dans FRONT, qui remplacera Nunito par Geist et Archivo (la faire deux fois ne sert à rien) ; la colonne `pcloud_fileid`, qui contient en réalité le chemin du fichier, garde son nom (la renommer demanderait une migration risquée pour aucun gain visible).
- Pourquoi : retirer ce qui ne sert plus rend chaque tâche suivante plus sûre et plus rapide, sans rien changer pour les spectateurs.
- Prise par : Lionel pour l'accord, orchestration pour les deux exclusions.

## 2026-12-03 : périmètre de MÉNAGE-1
- Décision : MÉNAGE-1 retire tout le code dont l'orchestration a vérifié qu'il n'est ni importé ni appelé (liste dans PASSATION.md, « Tâche en cours »), y compris `MediaGrid` et `getEnrichedMovie`, trouvés à la vérification. L'étiquette de qualité disparaît avec la page `/movie/[id]` ; la colonne `quality` reste en base et le scanner continue de l'écrire. La documentation Cursor périmée renvoie désormais aux fichiers de code qui portent les réglages au lieu d'en recopier les valeurs. La session ne fusionne pas : l'orchestration relit, Lionel fusionne.
- Pourquoi : une tâche de suppression qui touche aussi le fichier du lecteur mérite une relecture, même si rien ne doit changer pour les spectateurs. Retirer la colonne demanderait une migration pour aucun gain visible ; recopier des réglages dans la documentation la rend fausse à chaque changement.
- Prise par : orchestration.

## 2026-12-03 : MÉNAGE-1 étendue à `lib/media-processing/`
- Décision : après le retrait de la page `/movie/[id]`, tout `lib/media-processing/` (deux fichiers sans importeur) et les quatre fonctions de `lib/tmdb.ts` qui ne servaient qu'à lui sont retirés dans la même pull request, au lieu de garder le fichier vidé de `getEnrichedMovie`.
- Pourquoi : la consigne de départ limitait le retrait à ce qui ne servait qu'à cette fonction ; la session a montré que le fichier entier était devenu mort. Le retirer tout de suite évite une tâche de plus pour le même ménage.
- Prise par : orchestration.

## 2026-12-03 : une seule règle de nom, une seule recherche du dossier transcodé (MÉNAGE-2)
- Décision : la règle qui fabrique le nom du dossier transcodé n'existe plus qu'à un endroit. Deux usages distincts en découlent : où écrit une nouvelle conversion (inchangé : nom tiré du chemin tel que reçu, films à la racine, épisodes dans `series/`), et où se trouve le dossier existant d'un média (recherche sous chaque écriture des accents). Tout ce qui vérifie, marque ou supprime un dossier existant passe par la recherche. La route des sous-titres passe par le contrôle général des chemins et devient « privée » pour les caches, comme le reste de la lecture.
- Pourquoi : les recalculs séparés ne regardent qu'une écriture du nom. Un film copié depuis un Mac pourrait être reconverti à côté de son dossier, jamais marqué « transcodé », ou une suppression ne rien supprimer sans le dire. Rien ne change pour les conversions à venir ni pour la lecture des films existants.
- Prise par : orchestration (le principe faisait partie du découpage de MÉNAGE accepté par Lionel le 2026-12-03).

## 2026-12-03 : détails retenus pour MÉNAGE-2
- Décision : la recherche du dossier d'un média regarde seulement là où une conversion l'aurait écrit (racine pour un film, `series/` pour un épisode), et la suppression de l'admin suit le type enregistré en base. Avec deux dossiers pour un même média, le premier terminé fait foi pour la file et le marquage, le premier existant pour le nettoyage et la suppression. Les sous-titres ne sont servis que sous le nom exact écrit par le transcodeur, mis en cache une heure et en privé.
- Pourquoi : ne jamais supprimer le dossier d'un épisode en croyant supprimer un film, et l'inverse. Le format des sous-titres a été vérifié sur le NAS avant la fusion : les 5 060 fichiers existants passent.
- Prise par : session AC, acceptée par l'orchestration.

## 2026-12-03 : tests de bout en bout fiables (MÉNAGE-3)
- Décision : les tests du groupe « user » attendent un état visible au lieu d'un délai fixe et tournent à 3 navigateurs sur GitHub. Le test de redirection externe devient un test par adresse. Le test des favoris lit l'état de départ dans la réponse de l'application et remet toujours le compte de test en état. Les tests de l'interface n'utilisent jamais le film `TEST_MEDIA_ID`, réservé aux tests de l'API.
- Pourquoi : un test qui échoue par hasard fait perdre confiance dans tous les autres, et le groupe « user » à un test à la fois ralentissait chaque pull request. Trois passages verts sans aucun essai de rattrapage avant la fusion.
- Prise par : session AD, cadrage et acceptation de l'orchestration.

## 2026-12-03 : ménage de la base (MÉNAGE-4)
- Décision : suppression de quatre fonctions que le code n'appelle plus (`record_watch_completion`, ouverte à tous et capable d'écrire l'historique de n'importe qui, `get_series_episodes`, cassée, `get_credits_duration`, `cleanup_old_optimization_logs`) ; chemin de recherche fixé pour les trois fonctions de déclencheur restantes et appel direct de `handle_new_user` retiré ; une seule règle propriétaire sur `watch_history` ; suppression des trois positions de lecture sans utilisateur. Laissés : l'extension `pg_trgm` dans le schéma public et l'avertissement sur la durée des liens (choix du 2026-12-02). La table `media_optimization`, plus utilisée, reste en attendant une décision de Lionel.
- Pourquoi : fermer ce qui pouvait être appelé sans connexion et retirer ce qui ne sert plus, sans rien changer pour LEON, qui lit et écrit l'historique avec la clé de service.
- Prise par : Lionel (accord explicite pour les écritures), exécutée par l'orchestration.

## 2026-12-03 : mots de passe compromis, la page d'abord, le réglage ensuite
- Décision : la protection de Supabase contre les mots de passe présents dans une fuite connue sera activée, mais seulement après une tâche qui adapte la page « Choisissez votre mot de passe » : le mot de passe est contrôlé avant que le lien soit consommé, et un refus s'affiche avec un message clair.
- Pourquoi : aujourd'hui le lien d'invitation est consommé avant le refus de Supabase ; une personne invitée verrait « le lien ne peut plus servir » et devrait passer par « Mot de passe oublié ».
- Écartées : activer tout de suite en acceptant ce désagrément ; ne pas activer.
- Prise par : Lionel (option A), sur recommandation de l'orchestration.

## 2026-12-04 : contrôle des mots de passe compromis par LEON, avant de consommer le lien
- Décision : la route qui enregistre un nouveau mot de passe interroge elle-même le service Have I Been Pwned avant de vérifier le lien. Seuls les cinq premiers caractères d'une empreinte du mot de passe sont envoyés, jamais le mot de passe. Si le service ne répond pas en quelques secondes, LEON laisse passer et Supabase reste le dernier contrôle.
- Pourquoi : Supabase ne contrôle le mot de passe qu'après avoir consommé le lien. C'est le même service et la même méthode que Supabase utilise. Une panne de ce service ne doit empêcher personne de choisir son mot de passe.
- Prise par : orchestration (méthode), sur la décision de Lionel du 2026-12-03 (option A).

## 2026-12-04 : le serveur n'appelle plus ses propres routes par HTTP (MÉNAGE-5)
- Décision : le scan d'enrichissement des séries et l'ajout à la file après un import manuel appellent directement les fonctions du serveur. Le garde-fou « un scan à la fois » est partagé entre la route d'administration et le watcher. La route `app/api/truncate`, qui vidait toute la table des films et qu'aucun écran n'appelait, est retirée (accord de Lionel le 2026-12-03).
- Pourquoi : depuis la connexion obligatoire, ces appels internes partaient sans connexion et étaient refusés en silence. Un appel direct ne dépend plus de l'authentification des routes, qui reste inchangée.
- Prise par : orchestration, mise en œuvre par la session AG.

## 2026-12-04 : protection Supabase contre les mots de passe compromis activée
- Décision : réglage activé par Lionel dans Supabase, après la mise en ligne du contrôle fait par LEON avant de consommer le lien (essai réel réussi le 2026-12-04).
- Pourquoi : deux barrières, sans qu'un refus fasse perdre son lien à une personne invitée.
- Prise par : Lionel.

## 2026-12-04 : inventaire des dossiers transcodés (MÉNAGE-6)
- Décision : seuls les deux dossiers de films abandonnés (une fiche de 126 octets chacun, sans source ni fiche en base) sont retirés, sur validation de Lionel. Aucun autre dossier transcodé n'est supprimé.
- Pourquoi : l'inventaire du 2026-12-04 montre un NAS propre : 2 725 dossiers pour 522 films et 2 181 épisodes, tous reliés à la base, sauf ces deux restes et vingt bonus de Kaamelott (12 Go) dont les sources existent. Le manque de place vient des contenus eux-mêmes, pas de déchets ; le gain attendu est dans la reconversion des films 4K.
- Prise par : Lionel pour la suppression, orchestration pour le constat.

## 2026-12-04 : suppression des bonus de Kaamelott
- Décision : les vingt bonus de Kaamelott (documentaires « Aux Sources », bandes-annonces, bêtisiers, entretien, « Le jeu avec les limites », « La Genèse ») sont supprimés du NAS, fichiers d'origine et versions converties, sur liste validée. Les dix pilotes, qui sont des épisodes du catalogue, restent.
- Pourquoi : LEON ne les affiche pas, et supprimer seulement les versions converties les aurait fait reconvertir. Environ 19 Go libérés.
- Écartées : les laisser ; les laisser en notant l'idée d'afficher les bonus dans LEON.
- Prise par : Lionel.

## 2026-12-04 : reconversion des films 4K avancée, Dune 2 d'abord
- Décision : à la demande de Lionel, la reconversion des films 4K HDR commence avant ADMIN et FRONT. Un seul film la première nuit, Dune 2, comme essai réel de la conversion HDR sur un film entier. L'ancienne version est mise de côté (`ancien-4k`), supprimée seulement après validation à l'œil. Les autres suivront un par un.
- Pourquoi : la conversion HDR n'avait tourné que sur des extraits ; huit films d'un coup, sans surveillance, auraient pu rendre huit films indisponibles. Huit films demandent de toute façon plus d'une journée de conversion.
- Prise par : Lionel pour l'ordre, orchestration pour la méthode.

## 2026-12-04 : fin de MÉNAGE-6, réglages du NAS
- Décision : vérification des disques planifiée dans DSM tous les trois mois, la nuit seulement (1 h à 8 h), première exécution laissée au 2026-12-05 malgré les conversions en cours. Les réglages de mémoire du `docker-compose.yml` ne sont pas modifiés.
- Pourquoi : la dernière vérification datait de février 2026 ; elle ne peut que ralentir un peu une conversion, pas la casser. Le NAS a 16 Go de mémoire dont un demi utilisé : changer les réglages hérités n'apporterait rien et imposerait un redémarrage.
- Prise par : Lionel pour la planification (sur recommandation), orchestration pour la mémoire.

## 2026-12-04 : reconversion des treize films 4K HEVC d'un coup, masqués pendant leur conversion
- Décision : après le succès de Dune 2, les treize autres films 4K en HEVC (douze HDR et Riff Raff en SDR) sont reconvertis à la suite. Leurs anciennes versions sont mises de côté (`ancien-4k`) et supprimées seulement après validation. Les films sont masqués du catalogue pendant leur conversion (`is_transcoded` à faux en base) et réapparaissent d'eux-mêmes à la fin. Les deux films AV1 seront traités ensuite, un à la fois.
- Pourquoi : la méthode est éprouvée ; un film affiché mais illisible pendant deux jours serait pire qu'un film absent. La sonde a trouvé seize films 4K, pas huit.
- Prise par : Lionel (rythme et accord pour l'écriture en base), sur proposition de l'orchestration.

## 2026-12-04 : suppression de la table `media_optimization`
- Décision : la table `media_optimization` (438 lignes, dernière écriture en novembre 2025) est supprimée de la base. La migration sera versée au dépôt, et les types alignés, dans une petite tâche après les conversions.
- Pourquoi : plus aucun code ne la lit ni ne l'écrit, rien n'en dépend dans la base.
- Prise par : Lionel (accord explicite), exécutée par l'orchestration.

## 2026-12-04 : fin du chantier MÉNAGE, branches supprimées à la fusion
- Décision : toutes les branches déjà fusionnées sont supprimées (34 en local, 38 sur GitHub), et GitHub supprime désormais la branche d'une pull request dès sa fusion.
- Pourquoi : il ne reste que `main`, plus rien à trier à la main.
- Prise par : orchestration, mise en œuvre par la session AH.

## 2026-12-04 : admin en 4 entrées
- Décision : l'admin de LEON est refaite en 4 entrées : Tableau de bord, Médiathèque, Transcodage, Personnes. Les demandes de films des utilisateurs sont dans Médiathèque. L'écran Statistiques est supprimé, comme Scanner, Affiches, Génériques et Activité en tant qu'écrans séparés (leurs fonctions rejoignent les 4 entrées). Chaque chiffre affiché a une seule source. Identité Pixel Poule.
- Pourquoi : une dizaine d'écrans aujourd'hui, dont plusieurs se répètent ou se contredisent (constats du 2026-12-01).
- Écartées : les demandes dans Personnes ; une page d'historique de visionnage à part.
- Prise par : Lionel, sur proposition de l'orchestration.

## 2026-12-04 : ADMIN découpée en six tâches, remplacement écran par écran
- Décision : ADMIN-1 socle (coquille à 4 entrées, identité Pixel Poule en sombre, Geist servie par LEON, écrans actuels rangés dedans), ADMIN-2 Tableau de bord, ADMIN-3 Transcodage, ADMIN-4 Médiathèque, ADMIN-5 Personnes, ADMIN-6 retrait des anciens écrans et de l'ancienne feuille de style. Maquette des quatre écrans validée par Lionel avant tout code (https://claude.ai/artifact/QJgNqjt3pvXR8yDFSoLYy1).
- Pourquoi : l'admin reste utilisable après chaque tâche, et chaque écran s'essaie seul. Geist est fournie par LEON pour ne plus dépendre de Google Fonts à la fabrication.
- Prise par : Lionel (maquette et découpage), sur proposition de l'orchestration.

## 2026-12-04 : l'admin a sa propre coquille, sans l'en-tête du site (ADMIN-1)
- Décision : l'admin n'affiche plus l'en-tête du site. Sa colonne de gauche porte, en bas, « Retour à LEON » et « Se déconnecter » (même mécanisme de déconnexion que le site). L'écran affiché est donné par l'adresse (`/admin?vue=…&onglet=…`) ; une adresse inconnue retombe sur le Tableau de bord. Le contour de focus au clavier fait 2 px, par exception à la règle des filets fins.
- Pourquoi : conforme à la maquette validée ; un rechargement ou un lien revient au même écran ; sans ces deux liens, plus aucun moyen visible de quitter l'admin ou de se déconnecter.
- Prise par : session AI, complément demandé et accepté par l'orchestration.

## 2026-12-04 : FRONT applique la nouvelle charte sans changer l'expérience
- Décision : sur les pages vues par les utilisateurs, la navigation, les cartes et la structure restent celles d'aujourd'hui. FRONT ne change que l'habillage : police, couleurs, filets, rayons, boutons.
- Pourquoi : les utilisateurs connaissent LEON tel qu'il est ; seule l'identité doit rejoindre celle de Pixel Poule.
- Écartée : une nouvelle mise en page (film à la une en deux colonnes, en-tête en mots, fiche en page entière).
- Prise par : Lionel.

## 2026-12-06 : suppression des anciennes versions des treize films 4K
- Décision : le dossier `/volume1/docker/leon/ancien-4k` (treize anciennes versions en 4K, 47 Go) est supprimé du NAS.
- Pourquoi : les treize reconversions ont réussi par la puce sans repli (journal), chaque nouveau dossier a sa marque de fin, et Lionel a regardé les films choisis sans défaut (un premier démarrage lent, réussi au second essai). Gain net de la reconversion : environ 8 Go ; deux films (les Hobbit) ont grossi, la qualité constante suivant une image désormais plus riche.
- Prise par : Lionel, sur la liste présentée par l'orchestration.

## 2026-12-06 : sources des chiffres du Tableau de bord (ADMIN-2)
- Décision : une seule route d'administration en lecture seule fournit tout le Tableau de bord. Place sur le NAS lue directement sur le volume (aucun calcul de taille de dossiers) ; lectures en cours = positions de lecture mises à jour depuis moins de 5 minutes, comme l'écran Activité ; comptes de test `e2e-*` exclus de tous les chiffres ; signal Rouille réservé aux demandes de films en attente, aux conversions en échec et à un volume plein à 90 % ou plus. La ligne « vérification des disques » de la maquette est retirée.
- Pourquoi : les chiffres contradictoires de l'ancien tableau de bord venaient de sources multiples et de calculs lourds sur des millions de fichiers. LEON ne peut pas lire la planification des vérifications dans DSM.
- Prise par : orchestration, dans le cadre de la maquette validée par Lionel.

## 2026-12-06 : détails retenus pour le Tableau de bord (ADMIN-2)
- Décision : « en attente de conversion » compte films et épisodes non convertis ; le titre-phrase ne compte que les lignes Rouille (une conversion en cours n'en est pas une) ; la phrase grise donne un nombre de personnes, jamais de noms ; une source indisponible s'affiche « Indisponible pour le moment » plutôt qu'un zéro ; le menu de l'admin lit son compteur et la version dans la même route que le tableau de bord, interrogée toutes les 30 secondes quand l'onglet est visible.
- Pourquoi : un chiffre faux est pire qu'un chiffre absent, et une seule source évite les contradictions de l'ancien écran.
- Prise par : session AK, acceptée par l'orchestration.

## 2026-12-06 : ADMIN-3 découpée en deux, le service avant l'écran
- Décision : ADMIN-3A corrige le service de conversion pour que les boutons de l'écran soient sûrs : la pause manuelle gèle FFmpeg comme pendant une lecture et la conversion reprend où elle en était ; « Démarrer » et « Reprendre » répondent tout de suite au lieu d'attendre la fin de la file ; un échec peut être effacé de la liste. ADMIN-3B fait ensuite l'écran Transcodage de la maquette avec ces actions.
- Pourquoi : aujourd'hui la pause tue la conversion et la recommence de zéro (des heures perdues sur un film 4K), et l'écran attendrait indéfiniment la réponse de « Démarrer ». Un bouton « Mettre en pause » qui fait perdre le travail serait un piège. Deux livrables distincts, l'un sensible (conversion), l'autre visuel.
- Prise par : orchestration.

## 2026-12-06 : les échecs de conversion sont gardés à part (ADMIN-3A)
- Décision : chaque échec définitif est noté dans une liste à part (50 au plus, une entrée par fichier, gardée au redémarrage), avec une raison courte tirée de FFmpeg. Il en sort quand le même fichier réussit, quand on l'efface ou quand on le relance. Cette liste n'empêche jamais de remettre un fichier en file.
- Pourquoi : un échec n'était noté nulle part, le compteur restait à 0 et un film raté passait inaperçu.
- Prise par : orchestration, mise en œuvre par la session AL.

## 2026-12-06 : reconversion de Zootopie 2, qui sert d'essai à la pause manuelle
- Décision : Zootopie 2 (AV1 HDR) est reconverti maintenant, masqué du catalogue pendant la conversion, ancienne version mise de côté dans `ancien-4k` jusqu'à validation. Sa conversion, longue, sert à essayer sur le NAS la pause par gel livrée par ADMIN-3A.
- Pourquoi : l'essai de la pause demande une conversion en cours, et ce film restait à refaire.
- Prise par : Lionel (accord pour l'écriture en base), sur proposition de l'orchestration.

## 2026-12-06 : écran Transcodage, écarts acceptés par rapport à la maquette (ADMIN-3B)
- Décision : section « Échecs » en Rouille avec « Réessayer » et « Effacer » ; « Arrêter » et le nettoyage demandent une confirmation dans la page ; bouton « Démarrer » quand le service est arrêté et que des films attendent ; fin estimée calculée par l'écran, affichée seulement quand la conversion avance ; ni résolution produite ni taille dans les terminés récents.
- Pourquoi : ce que le service ne sait pas vraiment n'est pas affiché ; sans « Démarrer », la file ne pouvait plus repartir après un arrêt ; « Arrêter » fait perdre la conversion en cours.
- Prise par : session AM, acceptée par l'orchestration.

## 2026-12-07 : ADMIN-4 découpée en trois tâches
- Décision : ADMIN-4A la liste de la Médiathèque (films et séries, recherche, état, actions Fiche, Affiche, Supprimer, Scanner les dossiers, Ajouter un film) ; ADMIN-4B les demandes de films en haut de la Médiathèque ; ADMIN-4C le générique d'une série dans sa fiche, les films sans affiche repérés dans la liste, la fin des sous-onglets.
- Pourquoi : la Médiathèque remplace cinq anciens écrans ; chaque morceau doit pouvoir s'essayer seul.
- Prise par : orchestration, découpage accepté par Lionel.

## 2026-12-07 : liste de la Médiathèque et suppression (ADMIN-4A)
- Décision : la liste remplace le sous-onglet Bibliothèque ; la route de recherche existante reçoit un mode liste en lecture seule ; une suppression n'est possible qu'après lecture de son aperçu (sinon rien n'est supprimé) ; la suppression des fichiers d'origine passe par une case décochée par défaut, marquée « irréversible », et le bouton prend alors le nom « Supprimer, fichiers d'origine compris », au lieu de la double boîte de dialogue du navigateur ; une série partiellement convertie affiche le nombre d'épisodes convertis.
- Pourquoi : deux gestes délibérés et un libellé explicite protègent mieux qu'une boîte de dialogue qu'on valide par réflexe, et l'admin n'utilise plus de boîtes de dialogue du navigateur.
- Prise par : session AN, acceptée par l'orchestration.

## 2026-12-07 : chantier TÉLÉVERSEMENT après ADMIN
- Décision : un chantier permettra d'envoyer un film depuis l'admin, y compris hors du réseau local. Il vient après ADMIN et avant FRONT, et sera cadré le moment venu. D'ici là, un film s'ajoute en copiant le fichier dans le dossier des films du NAS.
- Pourquoi : « Ajouter un film » ne fait que rattacher une fiche à un fichier déjà présent ; Lionel veut pouvoir ajouter un film de n'importe où. Un film pèse plusieurs Go et Cloudflare limite chaque envoi à environ 100 Mo : il faut un envoi en morceaux.
- Écartée : garder seulement la copie par le Finder.
- Prise par : Lionel (option B).

## 2026-12-07 : demandes de films dans la Médiathèque (ADMIN-4B)
- Décision : « Refuser » garde la demande avec le statut refusé (jamais supprimée depuis l'écran) et dit que la personne n'est pas prévenue ; « Marquer comme ajouté » se défait pendant 8 secondes ; une demande traitée peut être remise en attente ; la section reste visible sur une ligne grise quand elle est vide ; la route signale les comptes de test sans transmettre les adresses.
- Pourquoi : aucune action de l'écran n'efface l'historique des demandes, et le lien du tableau de bord doit toujours trouver la section.
- Prise par : session AO, acceptée par l'orchestration.

## 2026-12-07 : la Médiathèque devient un seul écran (ADMIN-4C)
- Décision : plus de sous-onglets dans la Médiathèque ; les anciennes adresses mènent à l'écran ; le générique se règle série par série dans la fiche ; les titres sans affiche se filtrent dans la liste ; le retrait des films disparus passe par un aperçu puis une confirmation qui les nomme. Ne sont pas repris : la vue d'ensemble des génériques de toutes les séries, la grille de vignettes des affiches, la suppression d'une demande.
- Pourquoi : un seul endroit pour tout ce qui touche au catalogue, sans perdre une fonction utile.
- Prise par : session AP, acceptée par l'orchestration.

## 2026-12-07 : supprimer un compte depuis l'admin (ADMIN-5)
- Décision : supprimer un compte efface aussi ses demandes de films (en plus du profil, des favoris, des positions et de l'historique, effacés par la base). Ni son propre compte ni celui d'un administrateur ne peuvent être supprimés depuis l'admin. Chaque suppression, et chaque annulation d'invitation (compte jamais activé), passe par un aperçu de ce qui sera effacé et une confirmation dans la page avec un bouton qui nomme la personne.
- Pourquoi : la base refuse aujourd'hui de supprimer un compte qui a fait une demande ; ses demandes n'ont plus de sens sans lui, comme ses favoris. Aucune migration nécessaire.
- Écartées : garder les demandes marquées « compte supprimé » (migration) ; refuser la suppression tant qu'il reste des demandes.
- Prise par : Lionel (option A) pour les demandes, orchestration pour les garde-fous.

## 2026-12-07 : écran Personnes (ADMIN-5)
- Décision : un seul écran sans sous-onglets ; un compte est « activé » dès que son adresse est confirmée ou qu'il s'est connecté une fois ; la suppression d'une position de lecture par l'admin est gardée (« Lectures en cours ») ; l'historique filtrable et les statistiques par personne ne sont pas repris ; les journaux de la route des comptes n'écrivent plus d'adresse.
- Pourquoi : une ligne par personne suffit pour l'usage de Lionel ; une page d'historique à part avait été écartée le 2026-12-04.
- Prise par : session AQ, acceptée par l'orchestration.

## 2026-12-07 : ADMIN-6 découpée en trois tâches
- Décision : ADMIN-6A retire les anciens écrans de l'admin et les routes qui ne servent plus qu'à eux ; ADMIN-6B passe aux couleurs de l'admin les fenêtres restées à l'ancienne allure, puis retire l'ancienne feuille de style ; ADMIN-6C gère la connexion expirée dans l'admin, limite le retrait des films disparus aux films de l'aperçu et affiche les vrais titres dans « Terminés récemment ».
- Pourquoi : retirer d'abord ce qui n'est plus atteignable rend la suite plus sûre ; la feuille de style ne peut partir qu'une fois les fenêtres qui l'utilisent refaites.
- Prise par : orchestration, découpage accepté par Lionel.

## 2026-12-07 : la fin d'ADMIN en deux tâches, la connexion à part
- Décision : ADMIN-6C traite seule la connexion expirée dans l'admin (point unique de LECTURE-3B, retour après connexion avec les paramètres de l'adresse) ; ADMIN-6D regroupe quatre petites corrections : retrait des films disparus limité aux films de l'aperçu, vrais titres dans « Terminés récemment », « Import auto » qui lit le bon chemin, fenêtres fermées par Échap avec un focus bien placé.
- Pourquoi : la connexion est un changement sensible qui doit pouvoir être relu, essayé et annulé seul ; les quatre corrections sont petites et sans lien avec elle.
- Prise par : orchestration.

## 2026-12-07 : codes de réponse et retour après connexion (ADMIN-6C)
- Décision : les routes appelées par l'admin répondent 401 pour une connexion absente ou expirée et 403 pour un non-administrateur, jamais un 403 fixe ; aucune route ne répond 401 pour autre chose (l'erreur d'un service extérieur devient 502) ; une demande qui modifie quelque chose n'est renvoyée qu'après un 401 ; l'adresse de retour après connexion garde chemin et paramètres pour tout le site, 1 024 caractères au plus, et refuse tout ce qui pourrait mener hors de LEON.
- Pourquoi : avec un 403 fixe, une connexion expirée passait pour un refus et l'admin restait vide ; revenir sur l'écran exact évite de chercher où l'on était.
- Prise par : session AT, acceptée par l'orchestration.

## 2026-12-08 : garde-fous du retrait des films disparus et des fenêtres (ADMIN-6D)
- Décision : le retrait ne touche que les films montrés dans l'aperçu et encore absents au moment du clic ; il refuse d'agir si le dossier des films est illisible ou vide, ou si plus de 10 % du catalogue ou plus de 25 films semblent disparus ; un fichier est cherché sous les deux écritures des accents. Les fenêtres de l'admin se ferment par Échap ; le focus reste enfermé seulement dans les vraies fenêtres (Fiche, Affiche, Fond), pas dans les panneaux et confirmations de la page.
- Pourquoi : un disque déconnecté ou un nom accentué ne doit jamais pouvoir vider le catalogue ; enfermer le focus dans un panneau de la page gênerait plus qu'il n'aiderait.
- Prise par : orchestration (principe), session AU (seuil et détails), acceptés par l'orchestration.

## 2026-12-08 : périmètre du téléversement
- Décision : la première version envoie des films et des épisodes de séries ; plusieurs fichiers à la suite ; la fiche est trouvée automatiquement après l'envoi, comme pour un fichier copié sur le NAS. Envoi en morceaux d'environ 25 Mo, reprenable, sans nouvelle dépendance ; fichier assemblé à part puis déplacé d'un coup à sa place.
- Pourquoi : Lionel veut tout ajouter depuis l'admin, de n'importe où ; Cloudflare limite chaque envoi à 100 Mo et 100 secondes ; le watcher ne doit jamais voir un fichier incomplet.
- Écartées : films seulement ; un fichier à la fois ; choix de la fiche avant l'envoi.
- Prise par : Lionel (périmètre), orchestration (méthode).

## 2026-12-08 : rangement des fichiers envoyés
- Décision : un film envoyé va à la racine du dossier des films ; un épisode va dans le dossier de saison existant de sa série (reconnu par « SNN » à la fin de son nom, sans tenir compte de la casse), sinon dans un nouveau dossier « <Dossier de la série> SNN » ; une mini-série rangée sans dossier de saison reçoit ses épisodes à la racine de son dossier. Le nom d'un épisode doit contenir la marque « SxxEyy », comme l'exige déjà le watcher. Le fichier en cours d'envoi vit dans un dossier caché `.leon-uploads` de la destination (même montage, pour un déplacement d'un coup), ignoré par le watcher. Aucun fichier existant n'est jamais écrasé.
- Pourquoi : suivre le rangement actuel du NAS (relevé le 2026-12-08) pour que LEON reconnaisse les fichiers comme s'ils avaient été copiés à la main.
- Prise par : orchestration, découpage accepté par Lionel.

## 2026-12-08 : détails du serveur d'envoi (TÉLÉVERSEMENT-1)
- Décision : une nouvelle série dont le nom existe déjà (à la casse ou aux accents près) va dans le dossier existant ; une série vide reçoit « <Série> SNN » ; la destination est recalculée à la fin de l'envoi ; le déplacement final se fait par lien physique, qui ne peut rien écraser ; les fichiers de moins de 50 Mo et les films nommés SxxEyy sont refusés (le watcher les ignorerait ou les prendrait pour des épisodes) ; tout nom contenant « .. » est refusé ; place insuffisante : 507, morceau trop gros : 413.
- Pourquoi : qu'un fichier envoyé se comporte exactement comme un fichier copié à la main, sans jamais risquer d'écraser un fichier du NAS.
- Prise par : session AV, acceptée par l'orchestration.

## 2026-12-08 : écran d'envoi (TÉLÉVERSEMENT-2)
- Décision : dans la Médiathèque, « Ajouter » ouvre deux voies : envoyer depuis l'appareil (nouveau) ou rattacher un fichier déjà sur le NAS (l'ancien « Ajouter un film ») ; l'envoi est géré au niveau de la page de l'admin et continue quand on change d'entrée, avec un indicateur dans le menu ; le nom d'arrivée est modifiable avant l'envoi ; une coupure déclenche de nouveaux essais automatiques ; après un rechargement, on reprend en resélectionnant le même fichier ; l'avertissement standard du navigateur à la fermeture de la page pendant un envoi est la seule boîte du navigateur admise dans l'admin.
- Pourquoi : un envoi de plusieurs Go dure longtemps ; il ne doit ni s'arrêter parce qu'on regarde un autre écran, ni se perdre parce qu'on ferme l'onglet par mégarde.
- Prise par : orchestration.

## 2026-12-08 : droit d'écriture de LEON dans les dossiers des films et des séries
- Décision : les dossiers (et eux seuls, pas les fichiers vidéo) de `media/films` et `media/series` reçoivent le groupe 1001 (celui de LEON dans le conteneur), le droit d'écriture pour ce groupe et l'héritage du groupe pour les dossiers créés ensuite. Le propriétaire (1000) et ses droits ne changent pas.
- Pourquoi : LEON tourne sous l'utilisateur 1001 et ne pouvait rien créer dans ces dossiers (envoi refusé avec EACCES le 2026-12-08). Changer l'utilisateur de LEON aurait cassé l'écriture des conversions ; ouvrir l'écriture à tous aurait été trop large.
- Prise par : orchestration, commande lancée par Lionel.

## 2026-12-08 : FRONT découpé en six tâches
- Décision : FRONT-1 socle (polices servies par LEON, Geist et Archivo Expanded, fin de Nunito et de Google Fonts, couleurs de base) ; FRONT-2 en-tête et film à la une ; FRONT-3 rangées et cartes, pages Films, Séries, Ma liste, recherche ; FRONT-4 fiches ; FRONT-5 lecteur et bande-annonce (habillage seulement, essai sur la télé) ; FRONT-6 pages de connexion et de mot de passe, pages d'erreur, code mort. Chaque tâche relue par l'orchestration et fusionnée par Lionel.
- Pourquoi : une vingtaine de composants à rhabiller ; chaque morceau doit pouvoir s'essayer seul, sur ordinateur, téléphone et télé, sans changer l'expérience (décision du 2026-12-04).
- Prise par : orchestration, découpage accepté par Lionel.

## 2026-12-08 : polices et jetons communs (FRONT-1)
- Décision : Geist est posée une seule fois pour tout le site, admin comprise ; Archivo Expanded est l'instance validée de la charte (graisse 900, largeur 125), réduite au latin et versée au dépôt avec sa licence, sans préchargement tant qu'aucune page ne l'utilise ; le texte de base est le gris #8a8f98 ; les jetons communs vivent dans `styles/tokens.css` ; les anciens jetons restent tels quels jusqu'à ce que FRONT-2 à 6 rhabillent leurs composants.
- Pourquoi : plus aucune dépendance à Google Fonts à la fabrication (une panne avait fait échouer une mise en ligne le 2026-12-03) ; ne rien restyler par surprise avant chaque tâche.
- Prise par : session AX, acceptée par l'orchestration.

## 2026-12-08 : survol des affiches
- Décision : au survol d'une affiche (et pour la carte sélectionnée à la télécommande), un simple contour, sans agrandissement ni ombre.
- Pourquoi : conforme à la maquette validée et à l'esprit sobre de la charte ; le contour sert aussi de repère de sélection sur la télé.
- Écartée : léger agrandissement plus contour.
- Prise par : Lionel (option A).

## 2026-12-08 : en-tête et film à la une (FRONT-2)
- Décision : en-tête transparent au-dessus du film à la une, opaque avec un filet dès que la page défile ; sous 600 px, les liens Films / Séries / Ma liste passent sur une deuxième ligne pour garder des cibles de 44 px ; boutons dans l'ordre recherche, demande, compte ; titre du film à la une limité à 3 lignes avec points de suspension ; le bloc grandit avec son contenu ; sous-titres YouTube retirés des bandes-annonces (aussi dans les fiches) ; note affichée à une décimale ; pas de bouton « Lire » ajouté sur Séries (absent du code actuel) ; police Archivo préchargée sur tout le site (14 Ko).
- Pourquoi : conforme à la maquette, lisible avec les titres longs, rien ne passe à travers l'en-tête ni ne se cache dessous.
- Prise par : session AY, relue par l'orchestration ; complément demandé par Lionel après capture de /series.

## 2026-12-08 : téléversement d'une saison entière (TÉLÉVERSEMENT-3)
- Décision : pouvoir déposer ou choisir un dossier entier (une saison, ou une série avec ses dossiers de saisons) dans le panneau d'envoi, et régler la série et la saison une seule fois pour tous les épisodes préparés. Aucun changement côté serveur : chaque fichier reste un envoi séparé, avec les mêmes contrôles.
- Pourquoi : demande de Lionel ; aujourd'hui il faut prendre les fichiers un par un dans le dossier et corriger chaque épisode séparément quand le nom est mal fait.
- Ordre : avant FRONT-3, parce que la tâche est courte, isolée dans l'admin et utile tout de suite.
- Prise par : Lionel.

## 2026-12-09 : envoi qui continue partout et reprise en un geste (TÉLÉVERSEMENT-4)
- Décision : l'envoi de fichiers continue quand l'administrateur navigue dans tout LEON (Films, Séries, Ma liste), avec un petit indicateur de progression dans l'en-tête public, visible des seuls administrateurs. Après un rechargement, un message clair dit ce qui n'a pas été envoyé ; en redéposant le dossier (ou les fichiers), LEON écarte ce qui est déjà sur le NAS, reprend tout seul l'envoi interrompu et envoie le reste.
- Limite assumée : recharger la page, fermer l'onglet ou le navigateur arrête toujours l'envoi (règle des navigateurs : une page perd l'accès aux fichiers de l'ordinateur). L'avertissement du navigateur reste.
- Pourquoi : essai de Lionel sur la série OVNIs, envoi arrêté par un rechargement, reprise jugée « pas claire et pas pratique » ; il veut pouvoir quitter l'admin pendant un envoi.
- Rappel donné à Lionel : à la maison, copier le dossier directement sur le NAS reste le plus confortable pour une grosse saison (import automatique).
- Prise par : Lionel (avant FRONT-3).

## 2026-12-09 : rangées, cartes et titre à la une sur téléphone (FRONT-3)
- Décision : le titre du film à la une ne coupe jamais un mot ; il rapetisse jusqu'à ce que le mot le plus long tienne, au minimum 36 px sur ordinateur et tablette, 24 px sur téléphone ; en dessous seulement, coupure en dernier recours. Sur téléphone, titres de rangées à 24 px et boutons « i » et × des cartes « Continuer le visionnage » à 32 px visibles (zone de toucher confortable gardée). Toutes les rangées partagent un même composant ; cartes 240 × 360 sur ordinateur, 160 × 240 sur tablette, 128 × 192 sur téléphone ; boutons de « Continuer le visionnage » toujours visibles, comme dans la maquette.
- Pourquoi : « ENSORCELEUSES » restait coupé sur téléphone à 36 px ; 24 px reste un vrai titre sur un petit écran.
- Écartées : garder 36 px et accepter la coupure ; police normale (Geist) pour le titre sur téléphone.
- Prise par : Lionel (option A pour le titre) ; le reste par l'orchestration et la session BB.

## 2026-12-09 : fiches de films et de séries (FRONT-4)
- Décision : les deux fiches partagent une même fenêtre (Sheet) et une même gestion de fermeture et de sélection ; boutons communs avec le film à la une ; haut de fiche en 16:9 (460 px au moins) ; saisons en pilules ; épisodes en lignes avec image 16:9. Pas de bouton « Ma liste » sur la fiche d'une série : la page Ma liste ne montre que des films.
- Pourquoi : maquette validée ; un bouton « Ma liste » sur une série enregistrerait une série visible nulle part.
- Écartée pour l'instant : ajouter les séries à Ma liste (gardée comme idée pour après FRONT).
- Prise par : Lionel (option A pour Ma liste) ; le reste par la session BC, relu par l'orchestration.

## 2026-12-09 : lecteur vidéo (FRONT-5)
- Décision : habillage du lecteur dans le langage de FRONT-2 à 4 (dégradés haut et bas, Geist, icônes au trait, boutons ronds de 44 px, barre de progression blanche sans Rouille, menus en carte sombre, pilules partagées) ; temps restant affiché à droite ; titre seul en haut pour un film ; saisons en pilules dans la liste des épisodes ; une touche réaffiche les commandes (avant, seule la souris le faisait : la télécommande sélectionnait des boutons invisibles). Lecture, reprise, pistes et raccourcis inchangés.
- Pourquoi : cohérence avec le reste de l'interface publique, lisibilité et utilisation à la télécommande.
- Prise par : session BD, relue par l'orchestration.

## 2026-12-09 : pages restantes et ménage (FRONT-6)
- Décision : connexion et mots de passe dans une même carte sobre (logo, champs de 44 px, erreurs sous le champ concerné avec le petit carré Rouille de l'admin) ; pages « INTROUVABLE » et « OUPS » en Archivo, sans message technique (il part à Sentry) ; Ma liste en grille de cartes PosterCard, onglets en pilules ; bouton ↻ retiré (il ne mélangeait pas « À découvrir », qui change déjà à chaque chargement, et ses rechargements existent déjà ailleurs) ; jetons inexistants et code mort prouvé supprimés (DownloadQueue, FilterBar, SearchBar, IndexationStatus, ScanResult, SmartSearch, classes et variables globales inutilisées). Toutes les routes d'API gardées.
- Pourquoi : fin du chantier FRONT, cohérence de toute l'interface publique, code plus léger.
- Prise par : session BE, relue par l'orchestration.

## 2026-12-09 : chantier COURRIELS (nouveautés et demandes arrivées)
- Décision : LEON envoie lui-même deux courriels, par Resend, depuis ne-pas-repondre@leon.direct au nom de « LEON ». 1) Un résumé chaque vendredi vers 17 h (heure de Toronto) : les films et séries ajoutés dans la semaine, accompagnés d'une sélection « À découvrir » du catalogue ; aucun courriel s'il n'y a rien de nouveau ; tout le monde le reçoit, désabonnement d'un clic. 2) « Ta demande est arrivée » : à la seule personne qui a demandé un film ou une série, dès qu'il est ajouté.
- Moyens : une clé Resend propre à LEON, limitée à l'envoi depuis leon.direct, distincte de celle de Supabase ; formule gratuite de Resend (100 courriels par jour, 3 000 par mois), largement suffisante.
- Écartées : rythme toutes les deux semaines ou mensuel ; « À découvrir » envoyé seul ; inscription volontaire.
- Prise par : Lionel.

## 2026-12-09 : la mise à jour attend la fin des envois de fichiers (MISE-À-JOUR-1)
- Décision : LEON se déclare « occupé » pendant un envoi de fichier depuis l'admin, comme pendant une lecture ; Watchtower reporte alors la mise à jour. Les conversions ne retardent toujours pas la mise à jour (décision du 2026-12-01 maintenue).
- Pourquoi : un envoi coupé oblige à redéposer les fichiers ; une conversion coupée ne perd que son temps (elle repart de zéro en tête de file, ses fichiers partiels sont effacés au redémarrage), et attendre les conversions bloquerait les corrections pendant des heures.
- Écartées : attendre aussi les conversions, avec un plafond de 3 heures ou sans limite.
- Prise par : Lionel (option A).

## 2026-12-09 : détails des courriels, carte épisode suivant, protection des séries
- Ton : les courriels tutoient ; le site vouvoie. Choix de Lionel.
- Résumé du vendredi : préparé automatiquement (nouveautés, et 3 titres « À découvrir » notés 7,5 au moins) ; Lionel pourra dans l'admin retirer, ajouter et réordonner les nouveautés, changer « À découvrir » et ajouter un mot ; sans action, il part tel quel. Les nouveaux épisodes d'une série sont regroupés en une entrée ; chaque affiche ouvre la fiche (/films?fiche= ou /series?fiche=). COURRIELS-2b annoncera « ce qui est devenu disponible et n'a pas encore été annoncé », pour ne jamais rater un titre converti après le vendredi.
- Carte « épisode suivant » validée sur maquette par Lionel (anneau blanc, triangle Rouille, « À SUIVRE DANS 5 », bouton « Fermer »).
- Protection des séries : aucun nettoyage automatique ne touche aux séries si le dossier est illisible ou vide, ou si plus de 10 % (ou 25) des séries ou épisodes seraient concernés ; l'admin le voit sur le Tableau de bord. Un épisode posé hors d'un dossier de série est ignoré.
- Raccourcis du lecteur : une touche déjà prise par un élément (carte « épisode suivant ») n'est plus un raccourci ; un seul écouteur, pour qu'aucune touche ne soit perdue sur une télé lente.
- Prise par : Lionel pour le ton, le choix des films et la carte ; l'orchestration et les sessions pour le reste.

## 2026-12-10 : un résumé du vendredi plus chaleureux (COURRIELS-2c)
- Décision : salutation au prénom (« Salut Marie, », sinon « Salut, ») et phrase d'accueil vivante ; « Le film de la semaine » en grande image (choisi par LEON parmi les nouveautés, le mieux noté avec une image large, modifiable dans l'écran Courriel) avec titre en grandes capitales, note, résumé et bouton « Regarder sur LEON » ; « Le mot de Lionel » avec filet Rouille ; « Aussi arrivés cette semaine » en grille d'affiches ; « À découvrir » en lignes avec image large, genre, année et note ; fin « Bon visionnage, et à vendredi prochain. ».
- Pourquoi : Lionel trouvait la première version fade ; maquette validée le 2026-12-10 à 1 h 47.
- Prise par : Lionel (signature « Lionel », pas « Pixel »).

## 2026-12-10 : reporter une nouveauté (COURRIELS-2c)
- Décision : dans l'écran Courriel, chaque nouveauté proposée par LEON peut être « Reportée » (elle revient en tête la semaine suivante) ou « Retirée » (écartée pour de bon). Sans migration : le report vit dans les ajustements de l'édition. Une semaine sans nouveauté n'envoie toujours rien (choix maintenu par Lionel).
- Prise par : Lionel.

## 2026-12-10 : « Derniers ajouts » selon l'heure où un titre devient regardable (DISPONIBLE-1)
- Décision : LEON retient pour chaque film et chaque épisode l'heure où il devient regardable (available_at) ; les rangées « Derniers ajouts » (films, et séries par leur dernier épisode disponible) se trient selon cette heure ; le résumé du vendredi s'appuie sur la même information.
- Pourquoi : Lionel s'attend à voir en premier le dernier film devenu disponible, pas le dernier fichier déposé (ex. : trois films déposés en dernier restaient en tête alors que d'autres étaient convertis après).
- Prise par : Lionel, avant COURRIELS-3.

## 2026-12-10 : aucun travail d'arrière-plan hors du NAS (SÉCURITÉ-TESTS)
- Décision : le travail d'arrière-plan de LEON (surveillance des dossiers, synchronisation et file des conversions, remplissages, nettoyages, enrichissements, minuteries) ne démarre que sur le LEON du NAS, par un réglage posé dans l'image Docker, comme la minuterie du résumé. Les tests de GitHub et les serveurs locaux ne font que répondre aux pages. À terme, une base de test séparée.
- Pourquoi : les tests E2E de GitHub démarrent un LEON complet branché sur la base de production ; il a déjà écrit dans les vraies données (dates de 18 films).
- Prise par : Lionel, sur recommandation de l'orchestration, avant COURRIELS-3.

## 2026-12-10 : courriel « Ta demande est arrivée » (COURRIELS-3), détails
- Décision : quand un titre demandé devient regardable, LEON passe la demande à « ajoutée » et envoie un seul courriel à la personne qui l'a demandé (affiche ou grande image, résumé, bouton vers la fiche, tutoiement). Si Lionel marque lui-même une demande « ajoutée », le courriel part aussi, une seule fois. Ce courriel part même si la personne s'est désabonnée du résumé du vendredi : c'est la réponse à sa propre demande (le pied de page le dit). Les demandes déjà « ajoutées » avant la mise en ligne ne déclenchent aucun courriel.
- Pourquoi : chantier COURRIELS décidé par Lionel le 2026-12-09.
- Prise par : Lionel pour le principe ; l'orchestration pour les détails (modifiables par Lionel).

## 2026-12-10 : droits sur les demandes de films resserrés (COURRIELS-3)
- Décision : sur la table des demandes, un visiteur non connecté n'a plus aucun droit ; un membre connecté peut seulement lire ses propres demandes et en créer (colonnes de la demande, ni le statut ni rien sur le courriel). Tout le reste passe par le serveur de LEON (clé service-role), comme déjà. Chaque demande garde la trace du courriel envoyé (envoyé, refusé, sauté), pour n'en envoyer qu'un. Limites acceptées : pas de bouton pour réessayer un envoi refusé ; une demande en texte libre sans fiche n'envoie rien ; un « ajoutée » manuel part une minute après (« Annuler » possible).
- Pourquoi : la table donnait jusque-là tous les droits aux visiteurs et aux membres ; la mémoire du courriel évite les doublons après un redémarrage.
- Prise par : Lionel (accord du 2026-12-10, 16 h 12), sur recommandation de l'orchestration ; migration appliquée par l'orchestration.

## 2026-12-10 : base de test séparée, un second projet Supabase « LEON-test »
- Décision : les tests de GitHub (et les tests lancés sur le Mac) utiliseront un second projet Supabase, « LEON-test », dans l'organisation PixelPoule, région Canada central, avec la même structure que la production et un petit catalogue d'essai. La production ne reçoit plus aucune écriture des tests. Chaque future modification de la base est appliquée d'abord à LEON-test, puis à la production.
- Pourquoi : les tests E2E de GitHub démarrent un LEON complet branché sur la base de production avec la clé service-role, et y écrivent (comptes de test, favoris, positions, préférences de courriel ; dates de 18 films avant SÉCURITÉ-TESTS).
- Coût : environ 10 $ US par mois (taille Micro), soit environ 14 $ CA ; le crédit de calcul du forfait Pro est déjà consommé par les autres projets.
- Écartées : B, une base jetable lancée à chaque passage des tests (gratuite, mais demande d'abord un historique de migrations complet et ajoute une à deux minutes par passage) ; C, les branches de prévisualisation Supabase (payantes à l'heure, même prérequis).
- Prise par : Lionel (option A, 2026-12-10, 21 h 37), sur recommandation de l'orchestration.

## 2026-12-11 : seul le serveur de LEON accède à la base (SÉCURITÉ-BASE)
- Décision : tout accès serveur aux tables et au stockage passe par le client service-role (`createSupabaseAdmin`) ; la clé publique ne sert plus qu'à la connexion. Dans la base : plus aucun droit pour le rôle anon sur `public` (y compris pour les tables créées plus tard), plus d'écriture pour authenticated sur le catalogue, règles « pour tous » retirées, seau `custom-posters` rendu privé (inutilisé). Les règles « propriétaire » restent. Migration `20261211_security_base.sql`, appliquée à LEON-test puis à la production après la mise en ligne du code (`ee3911e`).
- Pourquoi : la clé publique, visible sur la page de connexion, permettait à n'importe qui de modifier ou supprimer le catalogue en appelant Supabase directement.
- Conséquence visible acceptée : `/api/credits-duration` applique enfin les réglages de générique saisis dans l'admin (avant : toujours 45 s).
- Règle pour la suite : toute nouvelle table est fermée par défaut ; l'accès se fait par une route du serveur qui contrôle qui demande.
- Prise par : Lionel (ordre, génériques, accord pour la production à 2 h 09), sur recommandation de l'orchestration ; écart par rapport au prompt (seau rendu privé) proposé par la session BS.

## 2026-12-11 : le bouton « Paramètres » ouvre une petite page de réglages du compte
- Décision : option B. Le bouton « Paramètres » du menu du compte ouvre une page avec le nom affiché, le changement de mot de passe et l'abonnement au résumé du vendredi.
- Pourquoi : le bouton ne faisait rien, et l'abonnement au résumé ne se gérait que par le lien du courriel.
- Écartée : A, retirer le bouton.
- Prise par : Lionel (2026-12-11, 15 h 38), sur recommandation de l'orchestration.

## 2026-12-12 : Sentry ne reçoit que le LEON de production (SENTRY-LOCAL)
- Décision : un seul interrupteur, `NEXT_PUBLIC_LEON_SENTRY=on`, posé dans l'étape de construction du Dockerfile et figé par `next.config.js` dans le code du navigateur, du serveur et du middleware. Toute autre construction (tests de GitHub, Mac) n'envoie rien, même avec un DSN. La construction n'envoie plus de cartes de code source ni de « release ». La ligne de démarrage `[BOOT] Sentry error reporting …` dit ce qu'il en est, et le workflow des tests exige « inactive ».
- Pourquoi : des erreurs de tests lancés sur le Mac arrivaient dans Sentry comme si c'était la production (alerte du 2026-12-09).
- Écartée : décider côté navigateur par une réponse du serveur (plus fragile, même résultat).
- Prise par : la session BW, acceptée par l'orchestration ; suit le principe de SÉCURITÉ-TESTS (un réglage propre à l'image du NAS).

## 2026-12-12 : Sentry en production, les erreurs seulement (SENTRY-PROD)
- Décision : option A. Le LEON de production envoie ses erreurs à Sentry, côté serveur et côté navigateur, sans mesures de performance (taux de traces à 0) ni enregistrement de sessions.
- Pourquoi : la production n'envoyait rien (DSN absent de l'image) ; être prévenu des vraies erreurs suffit, sans consommer de quota.
- Écartées : B, les réglages prévus dans le code (10 % des visites mesurées, 10 % des sessions avec erreur enregistrées) ; C, laisser éteint.
- Prise par : Lionel (2026-12-12, 1 h 21), sur recommandation de l'orchestration.

## 2026-12-12 : un seul bouton de rattrapage, qui ne retire jamais de film (ADMIN-RATTRAPAGE)
- Décision : « Scanner les dossiers » (Médiathèque) et « Rechercher de nouveaux fichiers » (Transcodage) deviennent un seul bouton de rattrapage dans la Médiathèque : il ajoute les fichiers oubliés au catalogue, les met en conversion, relance TMDB pour les films sans affiche et complète les séries. Il ne retire JAMAIS de film : le retrait reste le rôle du seul bouton protégé « Retirer les films disparus » (aperçu, seuils). Sont retirés : `/api/admin/enrich-series`, `/api/admin/cleanup-duplicate`, et les actions sans bouton ni appelant des routes de conversion et de file.
- Pourquoi : inventaire de la session BY (2026-12-12) : le scan retirait des films sans aperçu ni limite ni gestion des accents, et les films qu'il ajoutait n'étaient pas mis en conversion (invisibles) ; les deux outils sans bouton faisaient double emploi avec l'automatique.
- Ensuite : ADMIN-LÉGER, refus net hors du NAS des actions qui restent.
- Prise par : Lionel (2026-12-12, 3 h 22), sur recommandation de la session BY et de l'orchestration.

## 2026-12-12 : bandes-annonces sans les éléments de YouTube (BANDES-ANNONCES)
- Décision : les bandes-annonces restent (grand bandeau de l'accueil, fiches, cartes), mais rien de ce que YouTube affiche par-dessus ne doit se voir : nom de la chaîne, bouton lecture/pause, logo, suggestions, barre au survol. Elles tournent comme un fond animé ; le bouton son de LEON reste.
- Écartée : retirer les bandes-annonces.
- Prise par : Lionel (2026-12-12, 13 h 30 et 13 h 32).

## 2026-12-13 : bandes-annonces rapides, bouton pause de YouTube accepté au démarrage (BANDES-ANNONCES-2)
- Décision : la vidéo remplace l'affiche après 1 s de lecture réelle, sur tous les appareils, sans détection du type d'appareil. Le bouton pause rond de YouTube reste visible quelques secondes au démarrage : exception acceptée à la décision du 2026-12-12 (« rien de YouTube visible »). Nom de la chaîne, barre et suggestions restent cachés.
- Pourquoi : la mesure de la session CF montre que YouTube affiche ce bouton environ 4 s sur tous les appareils, sans réglage pour l'éviter ; attendre 4 s rendait la bande-annonce trop lente sur ordinateur (environ 4,7 s après l'ouverture d'une fiche, 1,6 s désormais).
- Écartées : A, attendre 4,3 s partout pour ne rien montrer ; une attente différente selon l'appareil.
- Prise par : Lionel (2026-12-13, 2 h 24).

## 2026-12-13 : titres d'épisodes, anglais en attendant le français (ÉPISODES-TITRES)
- Décision : option A. Quand TMDB n'a pas de titre français pour un épisode (il renvoie « Épisode N »), LEON affiche le titre anglais, ou à défaut le titre dans la langue originale de la série ; s'il n'y en a aucun, « Épisode N » reste. LEON revérifie régulièrement ces épisodes et prend le titre français dès qu'il existe.
- Pourquoi : 239 épisodes (20 séries, 30 saisons) portaient un titre générique, jamais rafraîchi après l'import.
- Écartées : B, garder « Épisode N » en attendant le français ; C, n'afficher que le numéro.
- Prise par : Lionel (2026-12-13, 4 h 05), sur recommandation de l'orchestration.

## 2026-12-11 : ménage des restes de tests en production (BASE-TEST-3)
- Décision : les 55 favoris du compte `e2e-user` et le compte `e2e-admin` sont supprimés de la production ; `e2e-user` reste, pour le contrôle après mise en ligne. Les 11 fichiers inutilisés du seau `custom-posters` sont supprimés par Lionel dans le tableau de bord. Le catalogue d'essai de LEON-test est porté à 55 films.
- Pourquoi : les tests ont leur propre base ; un compte inutile est une porte de plus.
- Prise par : Lionel (2026-12-11, 2 h 16 et 2 h 18), sur recommandation de l'orchestration.

## 2026-12-12 : les actions qui touchent au NAS ne fonctionnent que sur le NAS (ADMIN-LÉGER)
- Décision : toute route qui lance un travail lourd ou lit, écrit ou efface des fichiers du NAS passe par un garde-fou unique (`lib/nas-only.ts`, même réglage que le travail d'arrière-plan) : hors du NAS, réponse 503 « Cette action ne fonctionne que sur le LEON du NAS. ». Les lectures légères restent permises partout. Règle inscrite dans `.cursor/rules/api-routes.mdc` pour toute future route.
- Pourquoi : un LEON lancé ailleurs (tests, Mac) ne voit pas les fichiers et pourrait agir sur la mauvaise machine ou sur une base réelle.
- Conséquence acceptée : un vrai envoi et les vrais aperçus de suppression ne sont plus testés hors du NAS (tests unitaires seulement).
- Prise par : Lionel (option A, 2026-12-12), sur recommandation de l'orchestration.

## 2026-12-12 : plus aucune écriture sur le disque ouverte à un simple membre (ROUTES-MORTES, SOUS-TITRES-SÛRS)
- Décision : `/api/subtitles/download`, `/api/reveal-file` et `DELETE /api/hls` sont retirées. `/api/subtitles/fetch` n'écrit plus qu'à côté d'une vidéo du catalogue qui existe, sous un nom fabriqué par le serveur. `/api/stream-audio` est limitée à une copie par membre et deux en tout, avec nettoyage. La lecture ne pose plus la marque `.done`. Les racines `/Volumes`, `/tmp/leon-hls` et `/tmp/leon-audio-remux` sortent du contrôle des chemins.
- Pourquoi : une ancienne route laissait tout membre connecté écrire un fichier à un chemin de son choix sur le NAS.
- Limite acceptée : deux appareils sur le même compte qui changent de piste audio en même temps s'arrêtent mutuellement leur copie.
- Prise par : Lionel (accords du 2026-12-12), sur recommandation de l'orchestration et des sessions CA, CB et CC.

## 2026-12-12 : une seule règle pour les fichiers ignorés, fin de la règle de février 2026 (IMPORT-DÉFAUTS)
- Décision : un épisode (par son dossier ou par SxxEyy dans son nom) posé hors du dossier d'une série est ignoré par l'import ET n'est jamais mis en conversion, par aucun chemin (`lib/watcher/import-rule.ts`) ; l'import manuel le refuse. La vérification de cohérence lit toute la base page par page. La phase « Legacy fix », qui remettait visible tout titre créé avant le 2026-02-06, est retirée : un titre masqué exprès reste masqué.
- Pourquoi : conversions pour rien, vérification limitée à 1 000 lignes, masquages défaits en 5 minutes.
- Prise par : l'orchestration et la session CD (défauts techniques sans effet visible), dans la liste de petites tâches demandée par Lionel le 2026-12-11.

## 2026-12-13 : séries dans Ma liste (MA-LISTE-SÉRIES)
- Décision : le bouton « Ma liste » existe sur la fiche d'une série ; dans la page Ma liste, onglet « Favoris », films et séries sont mêlés, du plus récent au plus ancien. La rangée « Ma liste » de la page Films reste réservée aux films. Aucune migration (`favorites.media_type` vaut `movie` ou `series`).
- Prise par : Lionel pour le principe (2026-12-11) ; l'orchestration pour la présentation, proposée à Lionel avant la tâche et essayée par lui (« tout va bien », 2026-12-13).

## 2026-12-13 : « .. » refusé seulement comme segment de chemin (POINTS-DOUBLES)
- Décision : le contrôle des chemins (`lib/path-validator.ts`) ne refuse « .. » que lorsqu'il forme un segment entier (remontée de dossier) ; deux points dans un nom de fichier sont acceptés. Le chemin résolu doit toujours rester dans les racines permises. Refus explicite ajouté de `%2f`, `%5c` et `%2e`.
- Pourquoi : huit titres au nom contenant deux points (dont « Bobby Kennedy » et « Asteroid City ») ne démarraient pas. Renommer les fichiers sur le NAS a été écarté (fiche, dossier converti et positions de lecture attachés à l'ancien nom).
- Prise par : Lionel (2026-12-13), sur recommandation de l'orchestration.

## 2026-12-14 : les tests instables se corrigent à la cause (TESTS-STABLES)
- Décision : un test qui échoue par intermittence se diagnostique dans les journaux, puis se corrige à la cause dans le test ; on n'allonge pas un délai et on n'ajoute pas de nouvel essai pour masquer. Une pull request qui ne contient que des tests peut être fusionnée par la session quand tout est vert.
- Pourquoi : deux fichiers de tests faisaient échouer des passages GitHub au hasard (pull requests n° 96 et 98).
- Prise par : Lionel (« ok on le fait », 2026-12-13), sur recommandation de l'orchestration.

## 2026-12-14 : mise à jour de DSM et redémarrage du NAS
- Décision : DSM passe en 7.3.2-86009 Update 6 (version proposée par DSM), NAS redémarré la nuit, personne ne regardant. Avant tout redémarrage, les trois conteneurs (`leon`, `watchtower`, `cloudflared`) doivent être réglés pour redémarrer seuls (« unless-stopped ») : `cloudflared` ne l'était pas et a été corrigé. Watchtower lit ses identifiants ghcr.io avec une clé GitHub classique propre au NAS, droit `read:packages` seul, sans expiration. Adaptive MFA activée sur le compte administrateur de DSM.
- Pourquoi : 296 jours sans redémarrage et plusieurs corrections de sécurité de retard ; sans la correction de `cloudflared`, leon.direct serait resté injoignable après le redémarrage ; une clé qui expire arrêterait les mises en ligne sans prévenir.
- Constat : une mise à jour de DSM efface `/root/.docker/config.json` ; watchtower ne redémarrait pas tant que la connexion à ghcr.io n'était pas refaite. D'où la règle : les identifiants ghcr.io de watchtower vivent dans `/volume1/docker/leon/docker-auth/config.json`, jamais dans `/root` (fait le 2026-12-14 sur le NAS ; `docker-compose.nas.yml` du dépôt à aligner).
- Prise par : Lionel (mise à jour, redémarrage, clé sans expiration, Adaptive MFA), sur recommandation de l'orchestration ; réglage de `cloudflared` par l'orchestration.

## 2026-12-16 : LEON reste tel qu'il est (pistes « vivant » et vidéoclub écartées)
- Décision : aucune des pistes pour rendre LEON plus « vivant » n'est retenue, ni la direction « vidéoclub » (version avec le patron, puis version automatique où LEON parle). L'interface actuelle reste inchangée.
- Pourquoi : Lionel n'a pas le temps de faire vivre une animation éditoriale, et préfère garder LEON tel qu'il est.
- Trace : maquettes conservées dans le canevas (rangées « Vidéoclub » et « Vidéoclub automatique »).
- Prise par : Lionel (2026-12-16, 0 h 20).

## 2026-12-16 : suppression de la table `manual_matches` et de la vue `favorites_with_media`
- Décision : les deux objets inutilisés sont supprimés de la base par une migration (LEON-test d'abord, production après la mise en ligne du code qui les retire du fichier des types). Pas d'archive des 120 anciennes correspondances.
- Pourquoi : plus aucun code ne les utilise (MÉNAGE-8 pour la table ; la route des favoris a déjà sa solution de repli pour la vue) ; aucune dépendance ni clé étrangère (relevé du 2026-12-16).
- Écartée : les garder comme archive.
- Prise par : Lionel (2026-12-16, 1 h 05), sur recommandation de l'orchestration.

## 2026-12-16 : être prévenu de chaque message d'erreur vu par un membre (chantier ALERTES)
- Décision : option A. Chaque fois que LEON affiche un message d'erreur à un membre (lecture qui ne démarre pas ou s'arrête, morceau absent, piste de langue, sous-titres, fiche ou page qui ne s'affiche pas), LEON note l'incident (qui, quel titre, quel problème, quand) et envoie à Lionel un courriel en français par Resend, au plus un par titre et par type de problème dans la journée ; la liste apparaît aussi dans « ce qui demande son attention » du tableau de bord de l'admin.
- Pourquoi : le défaut des fichiers à double point (« Bobby Kennedy ») n'a été connu que parce qu'un membre l'a signalé ; Sentry ne remonte que les erreurs inattendues du code, pas les refus et messages que LEON affiche lui-même.
- Écartées : B, passer par Sentry (courriels techniques en anglais) ; C, un résumé quotidien (connu le lendemain).
- Prise par : Lionel (2026-12-16, 1 h 39), sur recommandation de l'orchestration.

## 2026-12-16 : surveillance de LEON injoignable par GitHub, et courriels des mises à jour
- Décision : un workflow GitHub (« Uptime watch ») vérifie toutes les 15 minutes que leon.direct répond (trois essais à une minute d'écart) ; son échec envoie le courriel de GitHub. Lionel reçoit aussi un courriel en français de LEON à chaque nouvelle version mise en ligne (dans ALERTES-1), et un courriel de DSM à chaque mise à jour du NAS installée.
- Pourquoi : rien ne prévenait d'une panne totale (NAS, courant, internet, tunnel) ; Lionel veut savoir quand LEON et le NAS changent de version.
- Écartée : un service dédié (UptimeRobot), qui demandait un compte de plus.
- Prise par : Lionel (« on fait aussi », 1 h 41 ; « oui les 2 », 1 h 43), sur recommandation de l'orchestration ; `[skip ci]` à la fusion par la session CP pour ne pas redémarrer LEON.

## 2026-12-17 : courriels de DSM par deux canaux
- Décision : les alertes du NAS (règle « Warning » : disques, volumes, pannes, mises à jour échouées) partent par le compte Synology de Lionel vers theboxoflio@gmail.com ; le courriel « mise à jour installée » part par un second canal, l'expéditeur Gmail theboxoflio@gmail.com relié à DSM par une autorisation Google, avec une règle personnelle « Mises à jour du NAS » limitée à l'événement « Mise à jour automatique du système ».
- Pourquoi : le compte Synology ne suit qu'une règle à la fois ; mettre les mises à jour dans la même règle aurait fait perdre les alertes de disque, et la règle « All » enverrait trop de courriels.
- Écartées : la règle « All » (trop bavarde) ; renoncer au courriel des mises à jour (Lionel le voulait).
- Prise par : Lionel (« crée cette règle pour les mises à jour », 12 h 18 ; choix du second canal, 12 h 27), sur recommandation de l'orchestration.

## 2026-12-25 : menu de l'admin sur téléphone, barre compacte
- Décision : sous 800 px de large, le menu de l'admin devient une barre compacte : « LEON Administration » sur une ligne, les cinq rubriques sur une seule ligne qui défile au doigt (carré rouge sur la rubrique active), « Retour à LEON », « Se déconnecter » et la version en bas de la page. L'affichage sur ordinateur ne change pas.
- Pourquoi : sur téléphone, le menu empilé occupait tout le premier écran et repoussait le tableau de bord.
- Écartée : B, un bouton « Menu » ouvrant un panneau (deux gestes pour changer de rubrique, rubrique courante invisible).
- Prise par : Lionel (« A », 2026-12-25 à 2 h 35), sur recommandation de l'orchestration.
