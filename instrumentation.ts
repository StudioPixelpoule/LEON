// Instrumentation pour Sentry et démarrage automatique des services
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config')

    // Background work only where LEON_BACKGROUND_JOBS=on, i.e. the Docker image
    // of the NAS (SÉCURITÉ-TESTS). Elsewhere this server reads the production
    // database too, and only answers requests. One line says which.
    const { announceBackgroundJobs } = await import('./lib/background-jobs')
    if (!announceBackgroundJobs()) return

    // Démarrer automatiquement le file watcher après un délai
    // pour s'assurer que l'app est complètement initialisée
    setTimeout(async () => {
      try {
        const { default: fileWatcher } = await import('./lib/file-watcher')

        if (!fileWatcher.isActive()) {
          console.log('🚀 [BOOT] Démarrage automatique du File Watcher...')
          await fileWatcher.start()
          console.log('✅ [BOOT] File Watcher actif - Les nouveaux fichiers seront détectés automatiquement')
        }
      } catch (error) {
        console.error('❌ [BOOT] Erreur démarrage File Watcher:', error)
      }
    }, 5000) // Attendre 5 secondes après le boot

    // Friday digest timer (COURRIELS-2b): it also needs EMAIL_DIGEST_SCHEDULER=on (the Docker image)
    try {
      const { startDigestScheduler } = await import('./lib/email/scheduler')
      startDigestScheduler()
    } catch (error) {
      console.error('[EMAIL] digest timer not started:', error instanceof Error ? error.name : 'unknown')
    }

    // « Ta demande est arrivée » (COURRIELS-3): film requests checked every 5 minutes
    try {
      const { startRequestArrivedTimer } = await import('./lib/email/request-arrived-scheduler')
      startRequestArrivedTimer()
    } catch (error) {
      console.error('[EMAIL] request-arrived timer not started:', error instanceof Error ? error.name : 'unknown')
    }

    // « LEON est à jour » (ALERTES-1): one email when the version in service changed
    try {
      const { startReleaseAnnouncement } = await import('./lib/incidents/release')
      startReleaseAnnouncement()
    } catch (error) {
      console.error('[RELEASE] version check not started:', error instanceof Error ? error.name : 'unknown')
    }

    // Provisional episode titles (TITRES-ÉPISODES): looked at again shortly after start-up, then once a day
    try {
      const { startEpisodeTitleRefresh } = await import('./lib/episode-titles/scheduler')
      startEpisodeTitleRefresh()
    } catch (error) {
      console.error('[TMDB] episode titles refresh not started:', error instanceof Error ? error.name : 'unknown')
    }
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config')
  }
}
