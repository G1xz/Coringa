import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createRoomServer } from '../lib/room-server.mjs';
import { RoomClient } from '../lib/room-client.mjs';
import { visionFixture } from './vision-fixture.mjs';
import { parseInvite } from '../lib/invite.mjs';
const profile = await mkdtemp(path.join(os.tmpdir(), 'coringa-desktop-'));
const server = createRoomServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const peer = new RoomClient();
let application, child, page;
try {
  const clipFolder = path.join(profile, 'clips');
  const env = { ...process.env, CORINGA_TEST: '1', CORINGA_TEST_PROFILE: profile, CORINGA_TEST_CLIP_FOLDER: clipFolder }; delete env.ELECTRON_RUN_AS_NODE;
  if (process.env.CORINGA_TEST_REAL_TUNNEL === '1') delete env.CORINGA_TEST_LOBBY_URL;
  else env.CORINGA_TEST_LOBBY_URL = `http://127.0.0.1:${server.address().port}`;
  const executable = process.env.CORINGA_EXECUTABLE || createRequire(import.meta.url)('electron');
  const probe = (await import('node:net')).createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const debugPort = probe.address().port; await new Promise(resolve => probe.close(resolve));
  child = spawn(executable, [...(process.env.CORINGA_EXECUTABLE ? [] : ['.']), '--do-not-de-elevate', '--remote-debugging-port=' + debugPort, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], { cwd: new URL('..', import.meta.url), env, windowsHide: true, stdio: 'ignore' });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { ready = (await fetch('http://127.0.0.1:' + debugPort + '/json/version')).ok; } catch {}
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.ok(ready, 'O aplicativo não abriu a conexão de teste.');
  application = await chromium.connectOverCDP('http://127.0.0.1:' + debugPort);
  for (let attempt = 0; attempt < 100 && !page; attempt++) {
    page = application.contexts()[0]?.pages()[0];
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page, 'A janela não foi criada.');
  page.setDefaultTimeout(10000);
  await page.waitForFunction(() => window.coringaDesktop?.isDesktop);
  await page.waitForLoadState('load');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const startAudio = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.length === 960 && this.buffer.getChannelData(0).some(value => Math.abs(value) > .1)) {
        window.receivedScreenAudio = true;
      }
      return startAudio.apply(this, args);
    };
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.testStreams = [];
    window.testMicrophones = [];
    function audioTone(frequency) {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const destination = context.createMediaStreamDestination();
      tone.frequency.value = frequency;
      tone.connect(destination);
      tone.start();
      return { context, track: destination.stream.getAudioTracks()[0] };
    }
    navigator.mediaDevices.getDisplayMedia = async options => {
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 360;
      const context = canvas.getContext('2d');
      context.fillRect(0, 0, 640, 360);
      const fps = options.video?.frameRate?.ideal || 12;
      const stream = canvas.captureStream(fps);
      if (options.audio) {
        const { context, track } = audioTone(440);
        stream.addTrack(track);
        const tracks = window.testAudioTracks ??= [];
        tracks.push({ audio: context, video: stream.getVideoTracks()[0] });
      }
      const drawing = setInterval(() => {
        if (stream.getVideoTracks()[0].readyState === 'ended') {
          clearInterval(drawing);
          const captured = window.testAudioTracks?.find(item => item.video === stream.getVideoTracks()[0]);
          if (captured) captured.audio.close();
          return;
        }
        context.fillStyle = context.fillStyle === '#000000' ? '#ffffff' : '#000000';
        context.fillRect(0, 0, 640, 360);
      }, Math.round(1000 / fps));
      window.testScreen = stream;
      return stream;
    };
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints.audio && constraints.video === false) {
        const fake = await original(constraints);
        if (!fake.getAudioTracks().length) throw new Error('O Electron não liberou o microfone.');
        fake.getTracks().forEach(track => track.stop());
        const { context, track } = audioTone(880);
        window.testMicrophones.push(track);
        const cleanup = setInterval(() => {
          if (track.readyState !== 'ended') return;
          clearInterval(cleanup);
          context.close();
        }, 100);
        return new MediaStream([track]);
      }
      if (constraints.audio !== false) throw new Error('O risômetro pediu áudio.');
      const stream = await original(constraints); window.testStreams.push(stream); return stream;
    };
  });
  await page.reload(); await page.locator('.nav-counter').click();
  await page.locator('#name').fill('Gui'); await page.locator('#save-name').click(); await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Sem rosto', { timeout: 30000 });
  await page.locator('#start').click();
  console.log('OK: modelo real e câmera sintética no Electron.');
  await page.locator('.nav-clips').click();
  assert.equal(new URL(page.url()).hash, '#clipes');
  assert.equal(await page.locator('#clip-mic').isChecked(), false);
  await page.locator('#clip-mic').check();
  await page.locator('#clip-fps').selectOption('60');
  await page.locator('#clip-duration').fill('5');
  await page.locator('#clip-start').click();
  await page.waitForFunction(() => document.querySelector('#clip-status').textContent.includes('alvo de 60 FPS'));
  assert.match(await page.locator('#clip-status').textContent(), /até 5s/);
  await page.waitForFunction(() => document.querySelector('#clip-audio-status').textContent.includes('som do Windows + microfone'));
  await page.waitForFunction(() => !document.querySelector('#clip-local').disabled);
  const captureTime = await page.locator('#clip-preview').evaluate(video => video.currentTime);
  await page.locator('.nav-rooms').click();
  await page.waitForFunction(time => document.querySelector('#clip-preview').currentTime > time + 6, captureTime);
  await page.locator('.nav-clips').click();
  assert.equal(await page.locator('#clip-save').isDisabled(), true);
  assert.match(await page.locator('#clip-destination').textContent(), /entre com sua conta/);
  await page.locator('#clip-local').click();
  await page.waitForFunction(() => document.querySelector('#clip-status').textContent.includes('Clipe salvo no PC.'));
  const [file] = await readdir(clipFolder);
  const clip = await readFile(path.join(clipFolder, file));
  assert.equal(clip.readUInt32BE(), 0x1a45dfa3);
  await page.locator('#clip-local-list').getByRole('button', { name: 'Assistir' }).click();
  await page.waitForFunction(() => document.querySelector('#clip-player').videoWidth === 640);
  const duration = await page.locator('#clip-player').evaluate(video => video.duration);
  assert.ok(duration >= 3 && duration <= 5.2, 'Duração real esperada entre 3 e 5,2s, recebido ' + duration);
  assert.ok(await page.evaluate(async data => {
    const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
    const context = new AudioContext();
    try {
      const audio = await context.decodeAudioData(bytes.buffer);
      const samples = audio.getChannelData(0).subarray(Math.round(.6 * audio.sampleRate), Math.round(.8 * audio.sampleRate));
      return [440, 880].every(frequency => {
        let real = 0, imaginary = 0;
        for (const [index, sample] of samples.entries()) {
          const angle = 2 * Math.PI * frequency * index / audio.sampleRate;
          real += sample * Math.cos(angle);
          imaginary += sample * Math.sin(angle);
        }
        return Math.hypot(real, imaginary) / samples.length > .08;
      });
    } finally { await context.close(); }
  }, clip.toString('base64')), 'O WebM precisa conter os tons do sistema e do microfone.');
  await page.getByRole('button', { name: 'Fechar vídeo' }).click();
  await page.locator('#clip-start').click();
  assert.equal(await page.evaluate(() => window.testScreen.getVideoTracks()[0].readyState), 'ended');
  assert.equal(await page.evaluate(() => window.testMicrophones.every(track => track.readyState === 'ended')), true);
  console.log('OK: captura privada com opção 60 FPS, exportação e reprodução de WebM.');
  await page.route('**/vision.js', route => route.fulfill({ contentType: 'text/javascript', body: visionFixture({ repeat: true, sustained: true }) }));
  await page.reload(); await page.locator('.nav-counter').click();
  await page.locator('#name').fill('Gui'); await page.locator('#save-name').click();
  await page.locator('.nav-rooms').click();
  await page.locator('#guest-rooms > summary').click();
  await page.locator('#online-room').click();
  await page.waitForFunction(() => {
    const code = document.querySelector('#room-code').value;
    const message = document.querySelector('#room-message').textContent;
    if (/^[a-f0-9]{16}$/.test(code)) return true;
    if (!document.querySelector('#online-room').disabled && !message.startsWith('Abrindo lobby')) throw new Error(message);
    return false;
  }, null, { timeout: 90000 });
  const invitation = await page.locator('#room-invite').inputValue();
  const invite = parseInvite(invitation);
  await page.locator('#copy-invite').click();
  assert.match(await page.locator('#copy-invite').textContent(), /copiado/);
  await peer.connect({ ...invite, name: 'Bia', create: false }); await peer.sync(7, true);
  const mediaFrames = [];
  peer.openMedia(data => mediaFrames.push(JSON.parse(data)), () => {});
  await page.locator('.nav-counter').click();
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#signal-label').textContent === 'Movimento de fala ignorado');
  assert.equal(await page.locator('#count').textContent(), '0');
  await page.waitForFunction(() => Number(document.querySelector('#count').textContent) >= 1);
  const beforeRename = Number(await page.locator('#count').textContent());
  assert.equal(await page.locator('#name').isDisabled(), false);
  await page.locator('#name').fill('Gui Atualizado'); await page.locator('#save-name').click();
  assert.equal(Number(await page.locator('#count').textContent()), beforeRename);
  await page.locator('.nav-rooms').click();
  await page.waitForFunction(() => document.querySelector('#room-ranking').textContent.includes('Gui Atualizado'));
  const sampleImage = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240; canvas.getContext('2d').drawImage(document.querySelector('#camera'), 0, 0, 320, 240); return canvas.toDataURL('image/jpeg', .4); });
  await peer.camera(sampleImage);
  await page.waitForFunction(() => [...document.querySelectorAll('#camera-grid img')].filter(img => !img.hidden && img.naturalWidth > 0).length === 2);
  assert.equal(await page.locator('#send-screen-mic').isChecked(), false);
  await page.locator('#send-screen-audio').uncheck();
  await page.locator('#send-screen-mic').check();
  await page.locator('#share-screen').click();
  await page.waitForFunction(() => document.querySelector('#screen-audio-status').textContent === 'Áudio ativo: microfone.');
  await page.waitForFunction(() => document.querySelector('#screen-grid img')?.naturalWidth === 640);
  await page.waitForTimeout(1200);
  assert.ok(mediaFrames.some(frame => frame.kind === 'screen' && frame.image));
  assert.ok(mediaFrames.some(frame => frame.kind === 'screen-audio' && frame.samples !== 'A'.repeat(2560)), 'O outro membro precisa receber o áudio do microfone.');
  assert.ok(mediaFrames.filter(frame => frame.kind === 'camera' && frame.image).length >= 5);
  await page.locator('#share-screen').click();
  await page.waitForFunction(() => document.querySelector('#screen-grid').hidden);
  assert.equal(await page.evaluate(() => window.testScreen.getVideoTracks()[0].readyState), 'ended');
  assert.equal(await page.evaluate(() => window.testMicrophones.every(track => track.readyState === 'ended')), true);
  await page.waitForTimeout(350);
  assert.equal(mediaFrames.filter(frame => frame.kind === 'screen').at(-1)?.image, null);
  await peer.sendMedia('screen', sampleImage);
  await peer.sendMedia('screen-audio', Buffer.alloc(1920, 32).toString('base64'));
  await page.waitForFunction(() => window.receivedScreenAudio === true);
  await peer.sendMedia('screen', null);
  assert.equal((await peer.sync(7, true)).members.length, 2);
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT, fullPage: true });
  const beforeHide = Number(await page.locator('#count').textContent());
  await page.evaluate(() => window.coringaDesktop.minimize());
  await page.waitForFunction(before => Number(document.querySelector('#count').textContent) > before, beforeHide, { timeout: 12000 });
  const beforeClose = Number(await page.locator('#count').textContent());
  await page.evaluate(() => window.coringaDesktop.closeWindow());
  await page.waitForFunction(before => Number(document.querySelector('#count').textContent) > before, beforeClose, { timeout: 12000 });
  assert.equal(await page.evaluate(() => window.testStreams.at(-1).getVideoTracks()[0].readyState), 'live');
  await page.waitForFunction(() => document.querySelector('#room-ranking').textContent.includes('Bia'));
  const snapshot = await peer.sync(7, true);
  assert.ok(snapshot.members.find(m => m.name === 'Gui Atualizado').count >= 2);
  await page.evaluate(() => document.querySelector('#start').click());
  const paused = await page.locator('#count').textContent();
  assert.equal(await page.evaluate(() => window.testStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))), true);
  await page.waitForFunction(() => ![...document.querySelectorAll('#camera-grid .camera-card')].some(card => card.textContent.includes('Gui Atualizado')));
  await page.waitForTimeout(1200); assert.equal(await page.locator('#count').textContent(), paused);
  await page.evaluate(() => {
    document.querySelector('#reset-room').click();
    document.querySelector('#confirm-room-reset').click();
  });
  await page.waitForFunction(() => {
    const scores = [...document.querySelectorAll('#room-ranking li strong')];
    return scores.length === 2 && scores.every(score => score.textContent === '0');
  });
  assert.equal(await page.locator('#count').textContent(), paused);
  await peer.sync(7, true, 'Bia', 0);
  await peer.sync(7, true, 'Bia', 1);
  await page.evaluate(() => document.querySelector('#leave-room').click());
  await page.waitForFunction(() => !document.querySelector('#join-invite').disabled);
  await page.locator('#room-invite').fill(invitation);
  await page.evaluate(() => document.querySelector('#join-invite').click());
  await page.waitForFunction(() => document.querySelector('#room-ranking').textContent.includes('Bia') && document.querySelector('#join-invite').disabled);
  assert.equal((await peer.sync(7, true)).members.length, 2, 'Reentrar não deve criar outra linha.');
  assert.deepEqual(errors, []);
  console.log('OK: risada contínua somou pontos extras a cada 4 segundos, minimizada e na bandeja; placar sincronizado; Pausar liberou a câmera.');
  const disconnected = new Promise(resolve => application.once('disconnected', resolve));
  await page.evaluate(() => window.coringaDesktop.quit()).catch(() => {});
  await Promise.race([disconnected, new Promise((_, reject) => setTimeout(() => reject(new Error('Sair não encerrou o aplicativo.')), 8000).unref())]);
  console.log('OK: Sair encerrou o aplicativo e a conexão da câmera.');
} finally {
  await peer.leave();
  if (application?.isConnected()) { await page?.evaluate(() => window.coringaDesktop?.quit()).catch(() => {}); await application.close(); }
  child?.kill();
  server.close();
  if (path.dirname(path.resolve(profile)) === path.resolve(os.tmpdir()) && path.basename(profile).startsWith('coringa-desktop-')) {
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}
