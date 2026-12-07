/**
 * The rule of the former Affiches sub-tab ("À valider"), kept as the reference
 * the Médiathèque rule (lacksPoster in lib/admin-library.ts) is checked against.
 * The data hook of that screen was removed with it (ADMIN-6A).
 */

/** Vérifie si un média nécessite une validation d'affiche */
export function needsPosterValidation(item: { poster_url?: string; tmdb_id?: number }): boolean {
  return !item.poster_url || item.poster_url.includes('placeholder') || !item.tmdb_id
}
