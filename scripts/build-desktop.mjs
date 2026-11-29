import { packager } from '@electron/packager';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
await access(new URL('../models/face_landmarker.task', import.meta.url));
await access(new URL('../vendor/cloudflared.exe', import.meta.url));
const paths = await packager({
  dir: fileURLToPath(new URL('..', import.meta.url)),
  name: 'Coringa', platform: 'win32', arch: 'x64', out: process.env.CORINGA_BUILD_OUT || 'dist', overwrite: true,
  asar: true, prune: true,
  ignore: [/^\/(?:\.git|dist|vendor|test|scripts|test-results|playwright-report)(?:\/|$)/, /^\/node_modules\/\./, /^\/models\/(?!face_landmarker\.task$)/, /\.map$/],
  extraResource: [fileURLToPath(new URL('../vendor/cloudflared.exe', import.meta.url)), fileURLToPath(new URL('../vendor/CLOUDFLARED-LICENSE', import.meta.url))],
  win32metadata: { CompanyName: 'Coringa', FileDescription: 'Contador de expressões de riso', ProductName: 'Coringa' },
});
console.log('Aplicativo criado:', paths.join(', '));
