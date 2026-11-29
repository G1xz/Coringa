import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const directory = new URL('../models/', import.meta.url);
const path = new URL('face_landmarker.task', directory);
const expected = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
await mkdir(directory, { recursive: true });
let installed = false;
try { installed = digest(await readFile(path)) === expected; } catch {}
if (installed) console.log('Modelo facial já instalado e verificado.');
else {
  console.log('Baixando MediaPipe Face Landmarker (~3,8 MB)…');
  const response = await fetch('https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task', { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Download falhou: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== expected) throw new Error('Checksum do modelo facial incorreto. Arquivo não instalado.');
  const temp = new URL('face_landmarker.task.tmp', directory);
  await writeFile(temp, bytes); await rm(path, { force: true }); await rename(temp, path);
}
console.log('Pronto. Execute npm start. A análise da câmera acontece no navegador.');
