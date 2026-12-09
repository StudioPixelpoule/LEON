/**
 * `sizes` attributes for next/image, one per layout. Each value mirrors the
 * CSS that sizes the image (named in the comment), so the browser picks the
 * smallest srcset candidate that is sharp at the screen's density.
 * Keep them in step with the CSS: if a card width changes, change it here.
 */
export const IMAGE_SIZES = {
  /** Full-width backdrop: home hero, trailer cover, /movie/[id] hero. */
  fullBleed: '100vw',
  /** Movie and series modal hero: .modal is 100% wide, max 1000px. */
  modalHero: '(max-width: 1000px) 100vw, 1000px',
  /** Row card (PosterCard in MovieRow, ContinueWatchingRow): --leon-poster-width in styles/tokens.css, 240 / 160 / 128px. */
  rowPoster: '(max-width: 599px) 128px, (max-width: 768px) 160px, 240px',
  /** Search results grid: minmax(200px, 1fr) columns, minmax(140px, 1fr) on phones. */
  searchGridPoster: '(max-width: 768px) 50vw, 270px',
  /** Ma liste grid: minmax(180px, 1fr) columns, minmax(140px, 1fr) on phones. */
  myListPoster: '(max-width: 768px) 50vw, 240px',
  /** Series sheet episode still (SeriesModal.module.css .episode): 160px, 128px on phones. */
  episodeStill: '(max-width: 599px) 128px, 160px',
  /** Sheet cast portrait (components/Sheet .castPhoto). */
  castPhoto: '104px',
  /** /movie/[id] poster and actor photo. */
  moviePagePoster: '300px',
  moviePageActor: '80px',
  /** SmartSearch result thumbnail (.resultPoster). */
  searchThumbnail: '50px',
  /** Player episode list: the lines of the series sheet (same as episodeStill). */
  playerEpisodeThumbnail: '(max-width: 599px) 128px, 160px',
  /** Player next-episode card (SimpleVideoPlayer.module.css .nextEpisodeOverlay): 288px, the card's width on phones. */
  playerNextEpisode: '(max-width: 768px) calc(100vw - 64px), 288px',

  // Admin screens (fixed-width thumbnails, values are their CSS widths)
  adminThumb40: '40px',
  adminThumb45: '45px',
  adminThumb60: '60px',
  adminDetailPoster: '100px',
  adminPosterChoice: '120px',
  adminStatsPoster: '120px',
  adminPostersGrid: '180px',
  adminPosterPreview: '280px',
  adminBackdropChoice: '300px',
  adminBackdropPreview: '480px',
} as const
