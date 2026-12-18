import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const tesseractEntry = require.resolve('tesseract.js');
const coreEntry = require.resolve('tesseract.js-core');
const languageEntry = require.resolve('@tesseract.js-data/eng');
const workerSource = path.resolve(path.dirname(tesseractEntry), '../dist/worker.min.js');
const coreSource = path.dirname(coreEntry);
const languageSource = path.join(path.dirname(languageEntry), '4.0.0', 'eng.traineddata.gz');

const workerTarget = path.join(publicDir, 'tesseract');
const coreTarget = path.join(workerTarget, 'core');
const languageTarget = path.join(publicDir, 'tessdata');
await mkdir(workerTarget, { recursive: true });
await mkdir(languageTarget, { recursive: true });
await rm(coreTarget, { recursive: true, force: true });
await mkdir(coreTarget, { recursive: true });
await copyFile(workerSource, path.join(workerTarget, 'worker.min.js'));
const coreFiles = (await readdir(coreSource)).filter(name => name.startsWith('tesseract-core'));
if (!coreFiles.some(name => name.includes('simd-lstm')) || !coreFiles.some(name => name.includes('wasm.js'))) {
  throw new Error('The installed Tesseract.js-core package is missing required WASM runtime files.');
}
for (const name of coreFiles) await copyFile(path.join(coreSource, name), path.join(coreTarget, name));
await copyFile(languageSource, path.join(languageTarget, 'eng.traineddata.gz'));
process.stdout.write('Copied Tesseract worker, WASM core and English language data into public assets.\n');
