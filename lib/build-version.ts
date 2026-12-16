/**
 * The version of LEON in service: the short commit LEON was built from
 * (NEXT_PUBLIC_BUILD_SHA, fixed at build time by next.config.js), « dev »
 * for a build without it. What /api/health answers, and what the
 * « LEON est à jour » email announces (ALERTES-1).
 */

/** A real version: a commit, 7 to 40 hexadecimal characters. */
export const VERSION_PATTERN = /^[0-9a-f]{7,40}$/

export function buildVersion(value: string | undefined = process.env.NEXT_PUBLIC_BUILD_SHA): string {
  return value?.trim() || 'dev'
}

export function isReleaseVersion(value: string): boolean {
  return VERSION_PATTERN.test(value)
}
