import { defineConfig } from 'vite';
import { createAiHandler } from './server/ai.mjs';
import { createTeamHandler } from './server/team.mjs';

const teamHandler = createTeamHandler();

export default defineConfig({
  plugins: [{
    name: 'boxline-local-services',
    configureServer(server) {
      server.middlewares.use(createAiHandler());
      server.middlewares.use(teamHandler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(createAiHandler());
      server.middlewares.use(teamHandler);
    }
  }]
});
