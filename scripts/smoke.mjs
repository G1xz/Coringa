import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import { visionFixture } from './vision-fixture.mjs';
const port = 3137, base = `http://localhost:${port}`;
const server = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '', browser;
server.stdout.on('data', d => { output += d; }); server.stderr.on('data', d => { output += d; });
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { ready = (await fetch(base + '/api/health')).ok; } catch {}
    if (ready) break;
    if (server.exitCode !== null) throw new Error(output);
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.ok(ready, output || 'Servidor não iniciou.');
  const health = await fetch(base + '/api/health');
  assert.equal((await health.json()).cameraOnly, true);
  assert.match(health.headers.get('permissions-policy'), /microphone=\(\)/);
  assert.equal((await fetch(base + '/api/classify', { method: 'POST', body: 'old audio endpoint' })).status, 404);
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const context = await browser.newContext({ permissions: ['camera'], viewport: { width: 1280, height: 1250 } });
  const page = await context.newPage();
  const errors = [], uploads = [], assets = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', req => { if (req.method() !== 'GET') uploads.push(req.url()); assets.push(req.url()); });
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.testStreams = []; window.testConstraints = [];
    navigator.mediaDevices.getUserMedia = async constraints => {
      window.testConstraints.push(constraints);
      const stream = await original(constraints); window.testStreams.push(stream); return stream;
    };
  });
  await page.goto(base);
  await page.locator('.nav-counter').click();
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#name-message').textContent.includes('Digite seu apelido'));
  await page.locator('#name').fill('Gui'); await page.locator('#save-name').click();
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Sem rosto', { timeout: 30000 });
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('#count').textContent(), '0');
  assert.ok(assets.some(url => url.endsWith('.wasm')));
  assert.ok(assets.some(url => url.endsWith('face_landmarker.task')));
  assert.equal(await page.evaluate(() => window.testConstraints.every(c => c.audio === false && c.video)), true);
  assert.equal(await page.evaluate(() => window.testStreams.every(s => s.getAudioTracks().length === 0)), true);
  await page.locator('#start').click();
  assert.equal(await page.evaluate(() => window.testStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))), true);
  console.log('OK: modelo MediaPipe e WASM reais no navegador, câmera sem rosto, nenhuma captura de áudio, liberação da câmera.');

  await page.route('**/vision.js', route => route.fulfill({ contentType: 'text/javascript', body: visionFixture() }));
  await page.reload();
  await page.locator('#name').fill('Gui'); await page.locator('#save-name').click();
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#signal-label').textContent === 'Movimento de fala ignorado');
  assert.equal(await page.locator('#count').textContent(), '0', 'Fala normal foi contada como risada.');
  await page.waitForFunction(() => document.querySelector('#count').textContent === '1');
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Vários rostos');
  assert.equal(await page.locator('#count').textContent(), '1');
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Sem rosto');
  await page.waitForFunction(() => document.querySelector('#count').textContent === '2', { timeout: 15000 });
  assert.equal(await page.locator('#name').isDisabled(), false);
  await page.locator('#name').fill('Gui Novo'); await page.locator('#save-name').click();
  assert.equal(await page.locator('#count').textContent(), '2');
  assert.equal(await page.locator('#ranking li').count(), 1);
  await page.locator('#start').click();
  assert.match(await page.locator('#ranking').textContent(), /Gui Novo2/);
  assert.equal(await page.evaluate(() => window.testStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))), true);
  const download = page.waitForEvent('download'); await page.locator('#export').click();
  assert.equal((await download).suggestedFilename(), 'coringa-placar.json');
  await page.reload(); assert.match(await page.locator('#ranking').textContent(), /Gui Novo2/);
  assert.equal(await page.locator('#name').inputValue(), 'Gui Novo');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.locator('#reset').click(); await page.locator('#cancel-reset').click();
  assert.match(await page.locator('#ranking').textContent(), /Gui Novo2/);
  await page.locator('#reset').click(); await page.locator('#confirm-reset').click();
  assert.equal(await page.locator('#ranking li').count(), 0);
  await page.route('**/vision.js', route => route.fulfill({ contentType: 'text/javascript', body: visionFixture({ repeat: true, sustained: true, immediate: true }) }));
  await page.reload(); await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#count').textContent === '1', null, { timeout: 2500 });
  assert.doesNotMatch(await page.locator('#status').textContent(), /Calibrando|Ajustando/);
  await page.locator('#start').click();
  await page.route('**/vision.js', route => route.fulfill({ contentType: 'text/javascript', body: 'export async function createVision() { throw new Error("Falha de modelo simulada"); }' }));
  await page.reload(); await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#hint').textContent.includes('Falha de modelo simulada'));
  assert.equal(await page.locator('#name').isDisabled(), false);
  assert.equal(await page.evaluate(() => window.testStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))), true);
  assert.deepEqual(uploads, []); assert.deepEqual(errors, []);
  if (process.env.SCREENSHOT) {
    await page.reload(); await page.setViewportSize({ width: 1280, height: 1250 });
    await page.screenshot({ path: process.env.SCREENSHOT, fullPage: true });
  }
  console.log('OK: expressões simuladas, calibração, contagem, múltiplos rostos, perda de rosto, placar, exportação, pausa, persistência, erro e layout móvel. Nenhum upload.');
} finally { await browser?.close(); server.kill(); }
