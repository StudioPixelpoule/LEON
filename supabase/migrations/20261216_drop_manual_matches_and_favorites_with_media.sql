-- Unused: no code reads or writes the manual_matches table or the
-- favorites_with_media view any more (the favorites route reads favorites,
-- media and series separately). Decided on 2026-12-16 (DECISIONS.md).
-- Nothing depends on them in production: no view, no foreign key towards them.
drop view if exists public.favorites_with_media;
drop table if exists public.manual_matches;
