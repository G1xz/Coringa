import http from 'node:http';
import { readFile, readdir, access } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export async function startLocalServer({ port = Number(process.env.PORT || 3000), microphone = false } = {}) {
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', task: 'application/octet-stream' };
const routes = new Map([
  ['/', './public/index.html'], ['/style.css', './public/style.css'],
  ['/app.js', './public/app.js'], ['/vision.js', './public/vision.js'],
  ['/room.js', './public/room.js'],
  ['/audio.js', './public/audio.js'], ['/audio-tap.js', './public/audio-tap.js'],
  ['/clips.js', './public/clips.js'],
  ['/vendor/mediabunny.mjs', './node_modules/mediabunny/dist/bundles/mediabunny.min.mjs'],
  ['/invite.mjs', './lib/invite.mjs'],
  ['/detector.mjs', './lib/detector.mjs'],
  ['/models/face_landmarker.task', './models/face_landmarker.task'],
  ['/vendor/vision_bundle.mjs', './node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'],
]);
for (const file of await readdir(new URL('./node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url))) {
  if (/^[\w.-]+\.(js|wasm)$/.test(file)) routes.set(`/vendor/wasm/${file}`, `./node_modules/@mediapipe/tasks-vision/wasm/${file}`);
}
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Permissions-Policy', 'microphone=' + (microphone ? '(self)' : '()') + ', camera=(self), display-capture=(self)');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'");
  const json = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
  try {
    if (![ `localhost:${port}`, `127.0.0.1:${port}` ].includes(req.headers.host)) return json(403, { error: 'Host não permitido.' });
    if (req.url === '/api/health' && req.method === 'GET') {
      try { await access(new URL('./models/face_landmarker.task', import.meta.url)); }
      catch { return json(503, { error: 'Execute npm run setup para instalar o modelo facial.' }); }
      return json(200, { ready: true, model: 'MediaPipe Face Landmarker', cameraOnly: true });
    }
    if (req.method !== 'GET' || !routes.has(req.url)) return json(404, { error: 'Não encontrado.' });
    const file = routes.get(req.url);
    const content = await readFile(new URL(file, import.meta.url));
    res.writeHead(200, { 'Content-Type': types[file.split('.').pop()] || 'application/octet-stream' }); res.end(content);
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent) json(500, { error: 'Arquivo indisponível. Execute npm ci e npm run setup.' });
    else res.end();
  }
});
server.requestTimeout = 10_000;
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => {
    port = server.address().port;
    resolve();
  });
});
return { server, url: `http://localhost:${port}` };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await startLocalServer();
  console.log(`Coringa facial pronto em ${url}`);
}
