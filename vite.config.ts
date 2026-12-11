import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * OCR runs fully offline: the Tesseract worker, its WebAssembly core and
 * the Tamil/English language data are served from ./ocr/ instead of a CDN.
 * They come straight from node_modules, so they always match the
 * installed tesseract.js version.
 */
const OCR_FILES: Record<string, string> = {
  'worker.min.js': 'tesseract.js/dist/worker.min.js',
  'tesseract-core-simd-lstm.wasm.js': 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-lstm.wasm.js': 'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tam.traineddata.gz': '@tesseract.js-data/tam/4.0.0_best_int/tam.traineddata.gz',
  'eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
}
const ocrFile = (name: string) => readFileSync(join(process.cwd(), 'node_modules', OCR_FILES[name]))

function ocrAssets(): Plugin {
  return {
    name: 'pdfmate-ocr-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.match(/\/ocr\/([\w.-]+)(?:\?.*)?$/)?.[1]
        if (!name || !OCR_FILES[name]) return next()
        res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        res.end(ocrFile(name))
      })
    },
    generateBundle() {
      for (const name of Object.keys(OCR_FILES)) this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: ocrFile(name) })
    },
  }
}

// base './' -> relative asset paths, so the build works inside the
// Android app (Capacitor) and on any static host.
export default defineConfig({
  base: './',
  plugins: [react(), ocrAssets()],
})
