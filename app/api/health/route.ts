/**
 * API Route: Health Check
 * GET /api/health
 * Lightweight public probe: server health, build version and whether a
 * playback is in progress (read by scripts/pre-update.sh before an update).
 * Must never expose anything about users or media.
 */

import { NextResponse } from 'next/server'
import { getPlaybackActivityTracker } from '@/lib/playback-activity'

export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    timestamp: Date.now(),
    uptime: process.uptime(),
    version: process.env.NEXT_PUBLIC_BUILD_SHA || 'dev',
    busy: getPlaybackActivityTracker().isBusy(),
  }, {
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Response-Time': '0',
    }
  })
}

export async function HEAD() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    }
  })
}
