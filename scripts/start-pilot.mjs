// An isolated, loopback-only preview; never points at office/live data.
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
try { await stat(path.join(root, 'dist', 'index.html')); }
catch {
  console.error('The prebuilt frontend is missing. Build it with npm ci and npm run build, or use the prebuilt preview ZIP.');
  process.exit(1);
}
const dataDir = path.join(process.env.LOCALAPPDATA || path.join(homedir(), '.local', 'share'), 'BoxlinePilot-v1');
await mkdir(dataDir, { recursive: true, mode: 0o700 });
const initialized = await readFile(path.join(dataDir, 'team.json'), 'utf8')
  .then(contents => Boolean(JSON.parse(contents).users?.length))
  .catch(error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
const setupToken = randomBytes(24).toString('hex');
const port = '4179';
const env = {
  ...process.env, NODE_ENV: 'production', OPENAI_API_KEY: '',
  HOST: '127.0.0.1', PORT: port, BOXLINE_DATA_DIR: dataDir,
  BOXLINE_COOKIE_SECURE: '0', BOXLINE_SETUP_TOKEN: setupToken
};
const server = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], {
  cwd: root, env, stdio: ['ignore', 'pipe', 'inherit']
});
let ready = false;
server.stdout.on('data', chunk => {
  const message = String(chunk);
  if (ready || !message.includes('Boxline listening')) return;
  ready = true;
  console.log('Boxline pilot: http://127.0.0.1:' + port);
  console.log('Test data only. Close this window to stop the pilot.');
  if (!initialized) console.log('First-admin setup token: ' + setupToken);
});
server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
server.on('exit', (code, signal) => {
  if (!signal) process.exitCode = code || 0;
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.kill(signal));
}
