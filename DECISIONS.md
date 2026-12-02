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
