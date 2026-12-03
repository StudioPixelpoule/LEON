'use client'

/**
 * next/image for TMDB images: the browser picks a width from srcset and the
 * TMDB loader turns it into the next TMDB size up (lib/images/tmdb-image.ts).
 * Images come straight from TMDB (or through /api/proxy-image when
 * `viaProxy` is set), never through the Next.js image optimizer.
 * Any other source (Supabase upload, local placeholder) is shown as is.
 */

import Image, { type ImageProps } from 'next/image'
import {
  createTmdbLoader,
  isTmdbImageUrl,
  proxyImageUrl,
  type TmdbImageKind,
} from '@/lib/images/tmdb-image'

const directLoaders: Record<TmdbImageKind, ReturnType<typeof createTmdbLoader>> = {
  poster: createTmdbLoader('poster'),
  backdrop: createTmdbLoader('backdrop'),
  profile: createTmdbLoader('profile'),
  still: createTmdbLoader('still'),
}

const proxyLoaders: Record<TmdbImageKind, ReturnType<typeof createTmdbLoader>> = {
  poster: createTmdbLoader('poster', true),
  backdrop: createTmdbLoader('backdrop', true),
  profile: createTmdbLoader('profile', true),
  still: createTmdbLoader('still', true),
}

export type TmdbImageProps = Omit<ImageProps, 'src' | 'loader' | 'unoptimized' | 'sizes'> & {
  src: string
  kind: TmdbImageKind
  /** Exact `sizes` attribute, from IMAGE_SIZES. */
  sizes: string
  /** Keep the /api/proxy-image detour (episode stills, TV modal). */
  viaProxy?: boolean
}

export default function TmdbImage({ src, kind, viaProxy = false, alt, ...rest }: TmdbImageProps) {
  if (!isTmdbImageUrl(src)) {
    return <Image src={viaProxy ? proxyImageUrl(src) : src} alt={alt} unoptimized {...rest} />
  }
  const loader = viaProxy ? proxyLoaders[kind] : directLoaders[kind]
  return <Image src={src} alt={alt} loader={loader} {...rest} />
}
