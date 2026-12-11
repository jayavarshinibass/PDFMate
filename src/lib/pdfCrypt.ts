/**
 * PDF passwords: remove them (Unlock, needs the password) and add them (Protect, AES-256).
 * Our own implementation of the PDF "Standard security handler" (RC4 40/128, AES-128, AES-256),
 * on top of pdf-lib's parser and writer. Pure bytes in, bytes out, so it is unit-tested in Node.
 *
 * pdf-lib can't read object streams of an encrypted file (they must be decrypted first), so for
 * Unlock we parse with object streams left packed, decrypt everything, then unpack them.
 */
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObjectStreamParser,
  PDFParser,
  PDFRawStream,
  PDFRef,
  PDFString,
  PDFWriter,
  PDFXRefStreamParser,
  type PDFContext,
  type PDFObject,
} from 'pdf-lib'
import { aesDecryptNoPad, aesEncrypt, aesEncryptNoPad, concat, equalBytes, md5, randomBytes, rc4, sha, type Bytes } from './cipher.ts'

/** What tools say when a PDF needs its password before they can work on it. */
export const LOCKED_MESSAGE = 'This PDF is locked with a password. Open it in “Unlock PDF” first, then try again.'

export class PasswordError extends Error {
  kind: 'need' | 'wrong'
  constructor(kind: 'need' | 'wrong') {
    super(kind === 'need' ? 'This PDF needs its password.' : 'That password is not right. Check it and try again.')
    this.name = 'PasswordError'
    this.kind = kind
  }
}

const PAD = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
])
const ENDOBJ = [...'endobj'].map((c) => c.charCodeAt(0))
const hex = (b: Bytes) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const toHexString = (b: Bytes) => PDFHexString.of(hex(b))
const utf8 = (s: string) => new TextEncoder().encode(s)

function strBytes(v: PDFObject | undefined): Bytes {
  if (v instanceof PDFString || v instanceof PDFHexString) return v.asBytes()
  return new Uint8Array(0)
}

/** Old handlers: password as Latin-1 bytes, padded/truncated to 32 with the standard pad. */
function pad32(pw: string): Bytes {
  const b = Uint8Array.from([...pw].slice(0, 32), (c) => {
    const cp = c.codePointAt(0)!
    return cp < 256 ? cp : 0x3f
  })
  return concat(b, PAD.subarray(0, 32 - b.length))
}

/** AES-256 handlers: UTF-8 (after a light SASLprep), at most 127 bytes. */
const pwUtf8 = (pw: string) => utf8(pw.normalize('NFKC')).subarray(0, 127)

/** ISO 32000-2 algorithm 2.B (R6), or plain SHA-256 (R5). */
async function hash2B(pw: Bytes, salt: Bytes, udata: Bytes, R: number): Promise<Bytes> {
  let k = await sha(256, concat(pw, salt, udata))
  if (R === 5) return k
  let e: Bytes = new Uint8Array([0])
  for (let i = 0; i < 64 || e[e.length - 1] > i - 32; i++) {
    const block = concat(pw, k, udata)
    const k1 = new Uint8Array(block.length * 64)
    for (let j = 0; j < 64; j++) k1.set(block, j * block.length)
    e = await aesEncryptNoPad(k.subarray(0, 16), k.subarray(16, 32), k1)
    let sum = 0
    for (let j = 0; j < 16; j++) sum += e[j]
    const m = sum % 3
    k = await sha(m === 0 ? 256 : m === 1 ? 384 : 512, e)
  }
  return k.subarray(0, 32)
}

type Method = 'rc4' | 'aesv2' | 'aesv3' | 'identity'
interface Handler {
  string: Method
  stream: Method
  encryptMetadata: boolean
  decrypt(method: Method, num: number, gen: number, data: Bytes): Promise<Bytes>
  /** true when the PDF opened with no password (it only had restrictions) */
  noOpenPassword: boolean
}

const num = (d: PDFDict, key: string, fallback = 0) => {
  const v = d.lookup(PDFName.of(key))
  return v instanceof PDFNumber ? v.asNumber() : fallback
}

function cryptMethod(enc: PDFDict, filterKey: string, V: number): Method {
  if (V < 4) return 'rc4'
  const name = enc.lookup(PDFName.of(filterKey))
  const cfName = name instanceof PDFName ? name.decodeText() : 'Identity'
  if (cfName === 'Identity') return 'identity'
  const cf = enc.lookupMaybe(PDFName.of('CF'), PDFDict)?.lookupMaybe(PDFName.of(cfName), PDFDict)
  const cfm = cf?.lookup(PDFName.of('CFM'))
  const m = cfm instanceof PDFName ? cfm.decodeText() : 'None'
  return m === 'AESV2' ? 'aesv2' : m === 'AESV3' ? 'aesv3' : m === 'V2' ? 'rc4' : 'identity'
}

async function makeHandler(enc: PDFDict, id0: Bytes, password: string): Promise<Handler | null> {
  const filter = enc.lookup(PDFName.of('Filter'))
  if (!(filter instanceof PDFName) || filter.decodeText() !== 'Standard') {
    throw new Error('This PDF is locked with a certificate (not a password), so it cannot be unlocked here.')
  }
  const V = num(enc, 'V')
  const R = num(enc, 'R')
  const O = strBytes(enc.lookup(PDFName.of('O')))
  const U = strBytes(enc.lookup(PDFName.of('U')))
  const P = num(enc, 'P')
  const em = enc.lookup(PDFName.of('EncryptMetadata'))
  const encryptMetadata = !(em instanceof PDFBool && !em.asBoolean())
  const string = cryptMethod(enc, 'StrF', V)
  const stream = cryptMethod(enc, 'StmF', V)

  let fileKey: Bytes | null = null
  if (R >= 5) {
    const pw = pwUtf8(password)
    const empty = new Uint8Array(0)
    if (equalBytes(await hash2B(pw, U.subarray(32, 40), empty, R), U.subarray(0, 32))) {
      const k = await hash2B(pw, U.subarray(40, 48), empty, R)
      fileKey = await aesDecryptNoPad(k, new Uint8Array(16), strBytes(enc.lookup(PDFName.of('UE'))))
    } else if (equalBytes(await hash2B(pw, O.subarray(32, 40), U.subarray(0, 48), R), O.subarray(0, 32))) {
      const k = await hash2B(pw, O.subarray(40, 48), U.subarray(0, 48), R)
      fileKey = await aesDecryptNoPad(k, new Uint8Array(16), strBytes(enc.lookup(PDFName.of('OE'))))
    }
  } else {
    const n = R === 2 ? 5 : V >= 4 ? 16 : Math.max(5, Math.min(16, Math.floor(num(enc, 'Length', 40) / 8)))
    const pBytes = new Uint8Array(4)
    new DataView(pBytes.buffer).setUint32(0, P >>> 0, true)
    const keyFrom = (pw: Bytes) => {
      let h = md5(concat(pw, O.subarray(0, 32), pBytes, id0, R >= 4 && !encryptMetadata ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array(0)))
      if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, n))
      return h.subarray(0, n)
    }
    const xorKey = (k: Bytes, i: number) => k.map((b) => b ^ i)
    const isUser = (key: Bytes) => {
      if (R === 2) return equalBytes(rc4(key, PAD), U.subarray(0, 32))
      let x = rc4(key, md5(concat(PAD, id0)))
      for (let i = 1; i <= 19; i++) x = rc4(xorKey(key, i), x)
      return equalBytes(x, U.subarray(0, 16))
    }
    const asUser = keyFrom(pad32(password))
    if (isUser(asUser)) fileKey = asUser
    else {
      // maybe it is the owner password: it unlocks the user password
      let h = md5(pad32(password))
      if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h)
      const ok = h.subarray(0, n)
      let user = O.subarray(0, 32)
      if (R === 2) user = rc4(ok, user)
      else for (let i = 19; i >= 0; i--) user = rc4(xorKey(ok, i), user)
      const k = keyFrom(user)
      if (isUser(k)) fileKey = k
    }
    if (fileKey) {
      const base = fileKey
      return {
        string,
        stream,
        encryptMetadata,
        noOpenPassword: false,
        decrypt: (m, objNum, gen, data) => decryptWith(m, objectKey(base, n, objNum, gen, m === 'aesv2'), data),
      }
    }
  }
  if (!fileKey) return null
  const key = fileKey
  return { string, stream, encryptMetadata, noOpenPassword: false, decrypt: (m, _n, _g, data) => decryptWith(m, key, data) }
}

function objectKey(fileKey: Bytes, n: number, objNum: number, gen: number, aes: boolean): Bytes {
  const extra = new Uint8Array([objNum & 255, (objNum >> 8) & 255, (objNum >> 16) & 255, gen & 255, (gen >> 8) & 255])
  const salt = aes ? new Uint8Array([0x73, 0x41, 0x6c, 0x54]) : new Uint8Array(0)
  return md5(concat(fileKey, extra, salt)).subarray(0, Math.min(n + 5, 16))
}

async function decryptWith(m: Method, key: Bytes, data: Bytes): Promise<Bytes> {
  if (m === 'identity') return data
  if (m === 'rc4') return rc4(key, data)
  if (data.length < 32) return new Uint8Array(0) // just an IV (or nothing): an empty string
  const plain = await aesDecryptNoPad(key, data.subarray(0, 16), data.subarray(16))
  const p = plain[plain.length - 1]
  if (p >= 1 && p <= 16 && plain.subarray(plain.length - p).every((b) => b === p)) return plain.subarray(0, plain.length - p)
  return plain
}

/** Walk a value, replacing every string with `fix(string bytes)`. Streams are handled by the caller. */
async function mapStrings(v: PDFObject, fix: (b: Bytes) => Promise<Bytes>): Promise<PDFObject> {
  if (v instanceof PDFString || v instanceof PDFHexString) return toHexString(await fix(v.asBytes()))
  if (v instanceof PDFArray) {
    for (let i = 0; i < v.size(); i++) v.set(i, await mapStrings(v.get(i), fix))
    return v
  }
  if (v instanceof PDFDict) {
    const isSig = v.get(PDFName.of('ByteRange')) !== undefined // signature /Contents are never encrypted
    for (const [k, val] of v.entries()) {
      if (isSig && k.decodeText() === 'Contents') continue
      v.set(k, await mapStrings(val, fix))
    }
    return v
  }
  return v
}

const isType = (d: PDFDict, t: string) => d.lookup(PDFName.of('Type')) === PDFName.of(t)

export interface UnlockResult {
  bytes: Bytes
  /** false: it wasn't locked at all */
  wasLocked: boolean
  /** it opened without a password (it only had print/copy restrictions) */
  onlyRestrictions: boolean
}

/** Is this PDF password protected or restricted? */
export async function isLocked(bytes: Bytes): Promise<boolean> {
  return (await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).isEncrypted
}

/**
 * Remove a PDF's password and restrictions. Tries without a password first (restriction-only
 * files); throws PasswordError('need' | 'wrong') when a password is required.
 */
export async function unlockPdf(bytes: Bytes, password = ''): Promise<UnlockResult> {
  // 1) parse, leaving object streams packed (they are still encrypted)
  const parser = PDFParser.forBytesWithOptions(bytes, Infinity, false, false)
  const packed: { ref: PDFRef; order: number }[] = []
  const order = new Map<string, number>()
  let counter = 0
  const p = parser as unknown as {
    parseIndirectObjectHeader(): PDFRef
    skipWhitespaceAndComments(): void
    parseObject(): PDFObject
    matchKeyword(k: number[]): boolean
    context: PDFContext
    parseIndirectObject(): Promise<PDFRef>
  }
  p.parseIndirectObject = async function () {
    const ref = p.parseIndirectObjectHeader()
    p.skipWhitespaceAndComments()
    const object = p.parseObject()
    p.skipWhitespaceAndComments()
    p.matchKeyword(ENDOBJ)
    if (object instanceof PDFRawStream && isType(object.dict, 'XRef')) {
      PDFXRefStreamParser.forStream(object).parseIntoContext()
    } else {
      p.context.assign(ref, object)
      order.set(ref.tag, ++counter)
      if (object instanceof PDFRawStream && isType(object.dict, 'ObjStm')) packed.push({ ref, order: counter })
    }
    return ref
  }
  const context = await parser.parseDocument()

  const encEntry = context.trailerInfo.Encrypt
  if (!encEntry) return { bytes, wasLocked: false, onlyRestrictions: false }
  const enc = context.lookup(encEntry)
  if (!(enc instanceof PDFDict)) throw new Error('This PDF is damaged: its lock information is missing.')
  const ids = context.trailerInfo.ID ? context.lookup(context.trailerInfo.ID) : undefined
  const id0 = ids instanceof PDFArray && ids.size() ? strBytes(ids.lookup(0)) : new Uint8Array(0)

  // 2) the key: no password first (only restrictions), then the one given
  let handler = await makeHandler(enc, id0, '')
  const onlyRestrictions = !!handler
  if (!handler) {
    if (!password) throw new PasswordError('need')
    handler = await makeHandler(enc, id0, password)
    if (!handler) throw new PasswordError('wrong')
  }
  const h = handler

  // 3) decrypt every string and stream
  const encRefTag = encEntry instanceof PDFRef ? encEntry.tag : ''
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (ref.tag === encRefTag) continue
    const fixStr = (b: Bytes) => h.decrypt(h.string, ref.objectNumber, ref.generationNumber, b)
    if (obj instanceof PDFRawStream) {
      await mapStrings(obj.dict, fixStr)
      const skip = !h.encryptMetadata && isType(obj.dict, 'Metadata')
      if (!skip) {
        const plain = await h.decrypt(h.stream, ref.objectNumber, ref.generationNumber, obj.contents)
        obj.dict.set(PDFName.of('Length'), PDFNumber.of(plain.length))
        context.assign(ref, PDFRawStream.of(obj.dict, plain))
      }
    } else {
      context.assign(ref, await mapStrings(obj, fixStr))
    }
  }

  // 4) unpack object streams (their objects are not encrypted on their own). Objects written
  //    later in the file (incremental updates) win over older packed copies.
  for (const { ref, order: at } of packed) {
    const stream = context.lookup(ref)
    if (!(stream instanceof PDFRawStream)) continue
    const newer = [...context.enumerateIndirectObjects()].filter(([r]) => (order.get(r.tag) ?? 0) > at)
    await PDFObjectStreamParser.forStream(stream).parseIntoContext()
    for (const [r, o] of newer) context.assign(r, o)
    context.delete(ref)
  }

  context.trailerInfo.Encrypt = undefined
  if (encEntry instanceof PDFRef) context.delete(encEntry)
  const out = await PDFWriter.forContext(context, 50).serializeToBuffer()
  return { bytes: out, wasLocked: true, onlyRestrictions }
}

export interface ProtectOptions {
  /** opening password (required) */
  password: string
  /** stop printing / copying / changing in apps that respect it (they need a separate owner password) */
  restrict?: boolean
}

/** Lock a PDF with a password: AES-256 (PDF 2.0, R6), opens in every current PDF reader. */
export async function protectPdf(bytes: Bytes, opts: ProtectOptions): Promise<Bytes> {
  if (!opts.password) throw new Error('Type a password first.')
  const first = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
  if (first.isEncrypted) throw new Error('This PDF already has a password. Unlock it first, then add a new one.')
  // write it out plainly once, so every object is a plain indirect object (no object streams)
  const plain = await first.save({ useObjectStreams: false, updateFieldAppearances: false })
  const doc = await PDFDocument.load(plain, { updateMetadata: false })
  const ctx = doc.context

  const fileKey = randomBytes(32)
  const empty = new Uint8Array(0)
  const zero = new Uint8Array(16)
  const userPw = pwUtf8(opts.password)
  const ownerPw = opts.restrict ? utf8(hex(randomBytes(16))) : userPw

  const uVal = randomBytes(8)
  const uKey = randomBytes(8)
  const U = concat(await hash2B(userPw, uVal, empty, 6), uVal, uKey)
  const UE = await aesEncryptNoPad(await hash2B(userPw, uKey, empty, 6), zero, fileKey)
  const oVal = randomBytes(8)
  const oKey = randomBytes(8)
  const O = concat(await hash2B(ownerPw, oVal, U, 6), oVal, oKey)
  const OE = await aesEncryptNoPad(await hash2B(ownerPw, oKey, U, 6), zero, fileKey)

  // permissions: everything, or (restrict) only screen reading + accessibility
  const allowed = opts.restrict ? 512 : 4 | 8 | 16 | 32 | 256 | 512 | 1024 | 2048
  const P = (0xfffff0c0 | allowed) | 0
  const permsBlock = new Uint8Array(16)
  new DataView(permsBlock.buffer).setInt32(0, P, true)
  permsBlock.set([255, 255, 255, 255, 0x54, 0x61, 0x64, 0x62], 4) // ....T adb
  permsBlock.set(randomBytes(4), 12)
  const Perms = await aesEncryptNoPad(fileKey, zero, permsBlock)

  const encryptData = async (data: Bytes) => {
    const iv = randomBytes(16)
    return concat(iv, await aesEncrypt(fileKey, iv, data))
  }
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      if (isType(obj.dict, 'XRef')) continue
      await mapStrings(obj.dict, encryptData)
      const data = await encryptData(obj.contents)
      obj.dict.set(PDFName.of('Length'), PDFNumber.of(data.length))
      ctx.assign(ref, PDFRawStream.of(obj.dict, data))
    } else {
      ctx.assign(ref, await mapStrings(obj, encryptData))
    }
  }

  const encDict = ctx.obj({
    Filter: 'Standard',
    V: 5,
    R: 6,
    Length: 256,
    CF: { StdCF: { AuthEvent: 'DocOpen', CFM: 'AESV3', Length: 32 } },
    StmF: 'StdCF',
    StrF: 'StdCF',
    P,
  })
  encDict.set(PDFName.of('O'), toHexString(O))
  encDict.set(PDFName.of('U'), toHexString(U))
  encDict.set(PDFName.of('OE'), toHexString(OE))
  encDict.set(PDFName.of('UE'), toHexString(UE))
  encDict.set(PDFName.of('Perms'), toHexString(Perms))
  encDict.set(PDFName.of('EncryptMetadata'), PDFBool.True)
  ctx.trailerInfo.Encrypt = ctx.register(encDict)
  if (!ctx.trailerInfo.ID) {
    const id = toHexString(randomBytes(16))
    ctx.trailerInfo.ID = ctx.obj([id, id])
  }
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false })
}
