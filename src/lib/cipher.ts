/**
 * Small crypto pieces for PDF passwords (our own code, no dependency):
 * MD5 and RC4 (needed by old PDF encryption, not in WebCrypto), plus thin
 * wrappers over WebCrypto for AES-CBC and SHA-2. Works in browsers and Node 20+.
 */
export type Bytes = Uint8Array

const subtle = () => globalThis.crypto.subtle

export function concat(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export function equalBytes(a: Bytes, b: Bytes): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export function randomBytes(n: number): Bytes {
  return globalThis.crypto.getRandomValues(new Uint8Array(n))
}

// ---------- MD5 (RFC 1321) ----------
const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21]
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0)

export function md5(input: Bytes): Bytes {
  const len = input.length
  const padded = new Uint8Array(((len + 8) >> 6) * 64 + 64)
  padded.set(input)
  padded[len] = 0x80
  const bits = len * 8
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, bits >>> 0, true)
  view.setUint32(padded.length - 4, Math.floor(bits / 2 ** 32), true)
  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const M = new Uint32Array(16)
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = view.getUint32(off + i * 4, true)
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i++) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const tmp = d
      d = c
      c = b
      const sum = (a + f + K[i] + M[g]) >>> 0
      b = (b + ((sum << S[i]) | (sum >>> (32 - S[i])))) >>> 0
      a = tmp
    }
    a0 = (a0 + a) >>> 0
    b0 = (b0 + b) >>> 0
    c0 = (c0 + c) >>> 0
    d0 = (d0 + d) >>> 0
  }
  const out = new Uint8Array(16)
  const ov = new DataView(out.buffer)
  ov.setUint32(0, a0, true)
  ov.setUint32(4, b0, true)
  ov.setUint32(8, c0, true)
  ov.setUint32(12, d0, true)
  return out
}

// ---------- RC4 ----------
export function rc4(key: Bytes, data: Bytes): Bytes {
  const s = new Uint8Array(256)
  for (let i = 0; i < 256; i++) s[i] = i
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255
    const t = s[i]
    s[i] = s[j]
    s[j] = t
  }
  const out = new Uint8Array(data.length)
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255
    j = (j + s[i]) & 255
    const t = s[i]
    s[i] = s[j]
    s[j] = t
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255]
  }
  return out
}

// ---------- AES-CBC and SHA-2 over WebCrypto ----------
const keyCache = new Map<string, Promise<CryptoKey>>()
function aesKey(raw: Bytes): Promise<CryptoKey> {
  const id = Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('')
  let k = keyCache.get(id)
  if (!k) {
    if (keyCache.size > 64) keyCache.clear()
    k = subtle().importKey('raw', raw as BufferSource, 'AES-CBC', false, ['encrypt', 'decrypt'])
    keyCache.set(id, k)
  }
  return k
}

/** AES-CBC encrypt with PKCS#7 padding (what PDF streams and strings use). */
export async function aesEncrypt(key: Bytes, iv: Bytes, data: Bytes): Promise<Bytes> {
  return new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: iv as BufferSource }, await aesKey(key), data as BufferSource))
}

/** AES-CBC encrypt of whole blocks, no padding added. */
export async function aesEncryptNoPad(key: Bytes, iv: Bytes, data: Bytes): Promise<Bytes> {
  return (await aesEncrypt(key, iv, data)).subarray(0, data.length)
}

/**
 * AES-CBC decrypt of whole blocks, no padding removed (and none required).
 * WebCrypto insists on valid padding, so we append one extra block that
 * decrypts to a full padding block, then drop it again.
 */
export async function aesDecryptNoPad(key: Bytes, iv: Bytes, data: Bytes): Promise<Bytes> {
  const whole = data.subarray(0, data.length - (data.length % 16))
  if (!whole.length) return new Uint8Array(0)
  const last = whole.subarray(whole.length - 16)
  const extra = (await aesEncrypt(key, last, new Uint8Array(16).fill(16))).subarray(0, 16)
  const plain = await subtle().decrypt({ name: 'AES-CBC', iv: iv as BufferSource }, await aesKey(key), concat(whole, extra) as BufferSource)
  return new Uint8Array(plain)
}

export async function sha(bits: 256 | 384 | 512, data: Bytes): Promise<Bytes> {
  return new Uint8Array(await subtle().digest(`SHA-${bits}`, data as BufferSource))
}
