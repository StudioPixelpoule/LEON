# Base de test LEON-test

Les tests de bout en bout (Playwright, dossier `e2e/`) démarrent un LEON complet
qui lit et écrit dans sa base. Cette base est **LEON-test**, un projet Supabase
séparé (`fhevztwtgpwyivjmfoih`), jamais la production :

- sur GitHub, `.github/workflows/e2e-tests.yml` prend les secrets
  `TEST_DB_SUPABASE_URL`, `TEST_DB_SUPABASE_ANON_KEY` et
  `TEST_DB_SUPABASE_SERVICE_ROLE_KEY` ;
- sur le Mac, `e2e/playwright.config.ts` utilise LEON-test dès que le fichier
  `.env.test-db.local` existe à la racine du dépôt (ignoré par Git, mêmes trois
  noms de variables). Sans ce fichier, rien ne change.

La fabrication de l'image (`deploy.yml`) et le contrôle après mise en ligne
(`post-deploy-check.yml`) restent sur la production.

LEON-test a la même structure que la production et ne contient que des données
d'essai : un petit catalogue copié de la production et les deux comptes de test.
Aucune donnée personnelle.

## Recréer une base de test vide

Appliquer `production-schema-2026-12-10.sql` à un projet Supabase neuf (éditeur
SQL du projet, ou `psql`). Ce fichier est la structure complète de la
production relevée le 2026-12-10 : tables, vues, fonctions, déclencheurs,
index, règles d'accès, droits, seau `custom-posters`.

**Ne jamais l'appliquer à la production.**

Si le projet change, mettre à jour la référence `LEON_TEST_REF` dans `seed.mjs`
et les trois secrets GitHub.

## La remplir

```bash
node e2e/test-db/seed.mjs
```

Le script :

- refuse de s'exécuter si la cible n'est pas LEON-test, ou si c'est la production ;
- **lit** la production (lecture seule) avec les clés de `.env`, et copie dans
  LEON-test, avec les mêmes identifiants : le film de `TEST_MEDIA_ID`, 54 autres
  films convertis de genres variés (55 en tout : plus de 50, pour que la
  médiathèque d'administration montre « Afficher plus »), la série de `TEST_SERIES_ID` et deux autres
  séries complètes, avec tous leurs épisodes (tables `media`, `series`,
  `seasons`, `episodes`, `series_credits_settings`) ;
- crée ou met à jour les comptes `TEST_USER_EMAIL` et `TEST_ADMIN_EMAIL`
  (adresse confirmée, mots de passe `TEST_USER_PASSWORD` et
  `TEST_ADMIN_PASSWORD` de `.env.test`) ;
- peut être relancé : il ne crée pas de doublons et retire de LEON-test les
  lignes du catalogue qui ne font pas partie de la sélection ;
- affiche les comptes (films, séries, épisodes, comptes).

Le choix des films et des séries suit ce que lisent les tests (commentaire en
tête de `seed.mjs`). Si un test a besoin d'une donnée de plus, adapter la
sélection du script, pas le test.

## Règle

**Toute modification de la base est appliquée d'abord à LEON-test, puis à la
production.** Une migration passe les tests de bout en bout sur LEON-test avant
d'être appliquée à la production. Après la migration, relancer `seed.mjs` si
elle touche le catalogue.
