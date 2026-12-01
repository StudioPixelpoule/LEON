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
