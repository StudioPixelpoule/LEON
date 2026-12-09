/**
 * The name of the file on the device for each upload opened in this browser
 * (TÉLÉVERSEMENT-2), kept in localStorage: after a reload, the file chosen
 * or dropped again is checked against it, even when it arrives on the NAS
 * under another name. Light on purpose: read by the upload panel and written
 * by the queue of the page.
 */

/** localStorage key: upload id → name of the file on the device */
export const DEVICE_NAMES_KEY = 'leon:upload-device-names'

function readNames(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(DEVICE_NAMES_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    // Storage refused or damaged: the name on the NAS is checked instead
    return {}
  }
}

function writeNames(names: Record<string, string>): void {
  try {
    if (Object.keys(names).length === 0) window.localStorage.removeItem(DEVICE_NAMES_KEY)
    else window.localStorage.setItem(DEVICE_NAMES_KEY, JSON.stringify(names))
  } catch {
    // Same as above
  }
}

/** Name of the file on the device for an upload opened in this browser, null when unknown */
export function deviceNameOf(uploadId: string): string | null {
  if (typeof window === 'undefined') return null
  const name = readNames()[uploadId]
  return typeof name === 'string' ? name : null
}

/** Remembers the name on the device of an upload just opened */
export function rememberDeviceName(uploadId: string, deviceFileName: string): void {
  if (typeof window === 'undefined') return
  const names = readNames()
  names[uploadId] = deviceFileName
  writeNames(names)
}

/** Forgets the device name of an upload over or abandoned */
export function forgetDeviceName(uploadId: string): void {
  if (typeof window === 'undefined') return
  const names = readNames()
  if (!(uploadId in names)) return
  delete names[uploadId]
  writeNames(names)
}
