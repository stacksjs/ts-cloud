import { gunzipSync } from 'node:zlib'

/** The bootstrap a server runs at first boot, whether or not it had to be compressed to fit. */
export function readUserData(userData: string): string {
  const packed = userData.match(/encoding: gz\+b64\n\s+content: \|\n((?: {6}\S+(?:\n|$))+)/)
  return packed ? gunzipSync(Buffer.from(packed[1].replace(/\s+/g, ''), 'base64')).toString() : userData
}
