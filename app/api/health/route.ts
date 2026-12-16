/**
 * API Route: Health Check
 * GET /api/health
 * Lightweight public probe: server health, build version and whether LEON
 * is busy, a playback or an upload in progress (read by scripts/pre-update.sh
 * before an update, see lib/server-activity.ts). Must never expose anything
 * about users, media or files, nor which activity makes LEON busy.
 */

import { NextResponse } from 'next/server'
import { getActivityTracker } from '@/lib/server-activity'
import { buildVersion } from '@/lib/build-version'

export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    timestamp: Date.now(),
    uptime: process.uptime(),
    version: buildVersion(),
    busy: getActivityTracker().isBusy(),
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
