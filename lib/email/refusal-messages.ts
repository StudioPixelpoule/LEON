/**
 * What the admin is told when Resend refuses a test email (shared by the
 * routes of « M'envoyer un courriel d'essai » and « M'envoyer le résumé de
 * cette semaine »). The site speaks to the administrator as « vous ».
 */

import type { RefusalReason } from './send'

export const REFUSAL_MESSAGES: Record<RefusalReason, string> = {
  rate_limited: 'Resend a refusé l’envoi : trop de demandes en même temps. Réessayez dans un instant.',
  quota_exceeded: 'Resend a refusé l’envoi : le quota de courriels du jour ou du mois est atteint.',
  unauthorized: 'Resend a refusé l’envoi : la clé est refusée ou n’a pas le droit d’écrire depuis leon.direct.',
  invalid: 'Resend a refusé ce courriel. Les journaux du serveur donnent le code de l’erreur.',
  unavailable: 'Resend ne répond pas pour le moment. Réessayez dans quelques minutes.',
}

export const NOT_CONFIGURED_MESSAGE = 'L’envoi n’est pas configuré : la clé RESEND_API_KEY manque sur le serveur.'
