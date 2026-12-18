import { defineConfig } from 'vite';
import { createAiHandler } from './server/ai.mjs';

export default defineConfig({
  plugins: [{
    name: 'purchase-order-ai',
    configureServer(server) { server.middlewares.use(createAiHandler()); },
    configurePreviewServer(server) { server.middlewares.use(createAiHandler()); }
  }]
});
