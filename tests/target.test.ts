// Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  coverCrop,
  formatLimit,
  highestQualityUnder,
  nextSmallerScale,
  parseSize,
  PDF_SCALES,
  sharperScaleFits,
} from '../src/lib/target.ts'

test('parseSize uses strict 1000-byte KB', () => {
  assert.equal(parseSize('200'), 200_000)
  assert.equal(parseSize('200 KB'), 200_000)
  assert.equal(parseSize('200kb'), 200_000)
  assert.equal(parseSize('1.5 MB'), 1_500_000)
  assert.equal(parseSize('2m'), 2_000_000)
  assert.equal(parseSize(''), null)
  assert.equal(parseSize('abc'), null)
  assert.equal(parseSize('0'), null)
  assert.equal(parseSize('-5'), null)
})

test('formatLimit', () => {
  assert.equal(formatLimit(200_000), '200 KB')
  assert.equal(formatLimit(1_000_000), '1 MB')
  assert.equal(formatLimit(1_500_000), '1.5 MB')
})

// Fake JPEG encoder: size grows with quality, like a real one
const fake = (bytesAtFull: number) => {
  const calls: number[] = []
  const encode = async (q: number) => (calls.push(q), { size: Math.round(bytesAtFull * (0.15 + 0.85 * q * q)) })
  return { encode, calls }
}

test('highestQualityUnder: picks the best quality that fits', async () => {
  const { encode, calls } = fake(100_000)
  const r = await highestQualityUnder(encode, 50_000)
  assert.ok(r.fits)
  assert.ok(r.result.size <= 50_000)
  assert.ok(r.result.size > 46_000, `should be close to the limit, got ${r.result.size}`)
  assert.ok(calls.length <= 9)
})

test('highestQualityUnder: already small / impossible', async () => {
  const small = await highestQualityUnder(fake(10_000).encode, 50_000)
  assert.deepEqual([small.fits, small.quality], [true, 0.95])
  const big = await highestQualityUnder(fake(10_000_000).encode, 50_000)
  assert.deepEqual([big.fits, big.quality], [false, 0.1])
})

test('scale guesses move in the right direction', () => {
  const i = PDF_SCALES.indexOf(1.3)
  // 4x too big -> about half the scale
  const next = nextSmallerScale(i, 800_000, 200_000)
  assert.ok(PDF_SCALES[next] <= 0.65 && PDF_SCALES[next] >= 0.5, `got ${PDF_SCALES[next]}`)
  // slightly too big -> just the next step
  assert.equal(nextSmallerScale(i, 210_000, 200_000), i + 1)
  // nothing smaller left
  assert.equal(nextSmallerScale(PDF_SCALES.length - 1, 999_999, 1), -1)
  // lots of room -> try sharper; tight -> don't
  assert.equal(sharperScaleFits(i, 50_000, 200_000), true)
  assert.equal(sharperScaleFits(i, 150_000, 200_000), false)
  assert.equal(sharperScaleFits(0, 1, 200_000), false)
})

test('coverCrop keeps the centre at the target shape', () => {
  // wide photo -> passport shape (3.5 : 4.5)
  const c = coverCrop(4000, 3000, 350, 450)
  assert.equal(c.sh, 3000)
  assert.equal(c.sw, Math.round(3000 * (350 / 450)))
  assert.equal(c.sx, Math.round((4000 - c.sw) / 2))
  // tall photo -> wide signature shape
  const s = coverCrop(1000, 2000, 300, 100)
  assert.deepEqual([s.sw, s.sh, s.sx], [1000, Math.round(1000 / 3), 0])
})

test('pickBest prefers sharp + clean, then just sharp', async () => {
  const { pickBest } = await import('../src/lib/target.ts')
  assert.deepEqual(
    pickBest([{ scale: 1.3, quality: 0.3 }, { scale: 1.1, quality: 0.52 }, { scale: 0.9, quality: 0.8 }]),
    { scale: 1.1, quality: 0.52 },
  )
  assert.deepEqual(pickBest([{ scale: 0.5, quality: 0.3 }, { scale: 0.6, quality: 0.3 }]), { scale: 0.6, quality: 0.3 })
  assert.equal(pickBest([]), null)
})
