/**
 * scripts/pre-update.sh (Watchtower pre-update hook) against a local fake
 * health server: exit 75 only when LEON reports a playback in progress.
 */

import { describe, it, expect, afterEach } from 'vitest'
import { spawn } from 'child_process'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import path from 'path'

const SCRIPT = path.resolve(__dirname, '../../scripts/pre-update.sh')

let server: Server | undefined

function startHealthServer(status: number, body: string): Promise<string> {
  return new Promise((resolve) => {
    server = createServer((_req, res) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(body)
    })
    server.listen(0, '127.0.0.1', () => {
      const { port } = server?.address() as AddressInfo
      resolve(`http://127.0.0.1:${port}/api/health`)
    })
  })
}

/** Reserves a port then frees it, so nothing listens on the returned URL. */
async function unreachableUrl(): Promise<string> {
  const url = await startHealthServer(200, '')
  await stopHealthServer()
  return url
}

function stopHealthServer(): Promise<void> {
  return new Promise((resolve) => {
    if (!server) return resolve()
    server.close(() => resolve())
    server = undefined
  })
}

function runScript(healthUrl: string): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn('sh', [SCRIPT], {
      env: { ...process.env, LEON_HEALTH_URL: healthUrl },
      stdio: 'ignore',
    })
    child.on('error', reject)
    child.on('close', (code) => resolve(code))
  })
}

function healthBody(busy: boolean): string {
  return JSON.stringify({ status: 'ok', timestamp: 1, uptime: 1, version: 'abc1234', busy })
}

describe('scripts/pre-update.sh', () => {
  afterEach(stopHealthServer)

  it('exits 75 when LEON is busy', async () => {
    const url = await startHealthServer(200, healthBody(true))
    expect(await runScript(url)).toBe(75)
  })

  it('exits 0 when LEON is idle', async () => {
    const url = await startHealthServer(200, healthBody(false))
    expect(await runScript(url)).toBe(0)
  })

  it('exits 0 when LEON is unreachable', async () => {
    expect(await runScript(await unreachableUrl())).toBe(0)
  })

  it('exits 0 when LEON answers an error without a busy flag', async () => {
    const url = await startHealthServer(500, '{"error":"boom"}')
    expect(await runScript(url)).toBe(0)
  })

  it('exits 0 when the health answer predates the busy flag', async () => {
    const url = await startHealthServer(200, '{"status":"ok","timestamp":1,"uptime":1}')
    expect(await runScript(url)).toBe(0)
  })
})
