import { defineConfig } from 'vite';
import { createAiHandler } from './server/ai.mjs';
import { referenceMiddleware } from './server/reference.mjs';

export default defineConfig({
  plugins: [{
    name: 'purchase-order-ai',
    configureServer(server) { server.middlewares.use(referenceMiddleware); server.middlewares.use(createAiHandler()); },
    configurePreviewServer(server) { server.middlewares.use(referenceMiddleware); server.middlewares.use(createAiHandler()); }
  }]
});
