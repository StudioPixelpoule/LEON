'use client'

/**
 * next/image for TMDB images: the browser picks a width from srcset and the
 * TMDB loader turns it into the next TMDB size up (lib/images/tmdb-image.ts).
 * Images come straight from image.tmdb.org, never through LEON's server
 * nor the Next.js image optimizer.
 * Any other source (a local placeholder such as /placeholder-backdrop.png,
 * or any address outside image.tmdb.org) is shown as is, unoptimized.
 */

import Image, { type ImageProps } from 'next/image'
import { createTmdbLoader, isTmdbImageUrl, type TmdbImageKind } from '@/lib/images/tmdb-image'

const loaders: Record<TmdbImageKind, ReturnType<typeof createTmdbLoader>> = {
  poster: createTmdbLoader('poster'),
  backdrop: createTmdbLoader('backdrop'),
  profile: createTmdbLoader('profile'),
  still: createTmdbLoader('still'),
}

export type TmdbImageProps = Omit<ImageProps, 'src' | 'loader' | 'unoptimized' | 'sizes'> & {
  src: string
  kind: TmdbImageKind
  /** Exact `sizes` attribute, from IMAGE_SIZES. */
  sizes: string
}

export default function TmdbImage({ src, kind, alt, ...rest }: TmdbImageProps) {
  if (!isTmdbImageUrl(src)) {
    return <Image src={src} alt={alt} unoptimized {...rest} />
  }
  return <Image src={src} alt={alt} loader={loaders[kind]} {...rest} />
}
