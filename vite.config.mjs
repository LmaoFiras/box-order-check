import { defineConfig, loadEnv } from 'vite';
import { createAiHandler } from './server/ai.mjs';
import { createTeamHandler } from './server/team.mjs';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  for (const [key, value] of Object.entries(env)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  const teamHandler = createTeamHandler();
  const aiHandler = createAiHandler({ authorize: req => teamHandler.currentUser(req) });

  return {
    plugins: [{
      name: 'boxline-local-services',
      configureServer(server) {
        server.middlewares.use(aiHandler);
        server.middlewares.use(teamHandler);
      },
      configurePreviewServer(server) {
        server.middlewares.use(aiHandler);
        server.middlewares.use(teamHandler);
      }
    }]
  };
});
