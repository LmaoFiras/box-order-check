import { defineConfig } from 'vite';
import { createAiHandler } from './server/ai.mjs';
import { copyFileSync, mkdirSync, createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const ocrAssets = {
  '/ocr/worker.min.js': 'node_modules/tesseract.js/dist/worker.min.js',
  '/ocr/tesseract-core-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  '/ocr/lang/eng.traineddata.gz': 'node_modules/@tesseract.js-data/eng/4.0.0/eng.traineddata.gz'
};

export default defineConfig({
  plugins: [{
    name: 'local-order-services',
    configureServer(server) {
      server.middlewares.use(createAiHandler());
      server.middlewares.use((req, res, next) => {
        const asset = ocrAssets[(req.url || '').split('?')[0]];
        if (!asset) return next();
        res.setHeader('Content-Type', asset.endsWith('.gz') ? 'application/gzip' : 'text/javascript');
        createReadStream(resolve(root, asset)).pipe(res);
      });
    },
    configurePreviewServer(server) { server.middlewares.use(createAiHandler()); },
    closeBundle() {
      for (const [url, source] of Object.entries(ocrAssets)) {
        const target = resolve(root, 'dist', url.slice(1));
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(resolve(root, source), target);
      }
    }
  }]
});
