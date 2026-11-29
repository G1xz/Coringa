import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createRoomServer } from '../lib/room-server.mjs';
import { RoomClient } from '../lib/room-client.mjs';
import { QuickTunnel } from '../lib/quick-tunnel.mjs';
import { requestJSON } from '../lib/http-json.mjs';
const server = createRoomServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const tunnel = new QuickTunnel({ executable: fileURLToPath(new URL('../vendor/cloudflared.exe', import.meta.url)), directory: fileURLToPath(new URL('../../tunnel-smoke/', import.meta.url)) });
const host = new RoomClient(), guest = new RoomClient();
try {
  console.log('Verificando lobby pela internet…');
  const url = await tunnel.start(server.address().port);
  const { code } = await host.connect({ server: url, name: 'Teste anfitrião', create: true });
  await guest.connect({ server: url, code, name: 'Teste convidado', create: false });
  await host.sync(2, true); await guest.sync(5, true);
  const snapshot = await host.sync(2, true);
  assert.deepEqual(snapshot.members.map(member => member.count), [5, 2]);
  assert.equal((await requestJSON(url + '/models/face_landmarker.task')).status, 404);
  const frames = new Map();
  host.openMedia(() => {}, () => {});
  guest.openMedia(data => {
    const frame = JSON.parse(data);
    frames.set(frame.kind, frame.image);
  }, () => {});
  const image = 'data:image/jpeg;base64,' + (await readFile(new URL('../test/fixtures/camera.jpg', import.meta.url))).toString('base64');
  for (let i = 0; i < 40 && (!frames.get('camera') || !frames.get('screen')); i++) {
    host.sendMedia('camera', image);
    host.sendMedia('screen', image);
    await delay(250);
  }
  assert.equal(frames.get('camera'), image);
  assert.equal(frames.get('screen'), image);
  console.log('OK: lobby público, placar, câmera e tela recebidos por dois clientes via Cloudflare.');
} catch (error) {
  console.error('Diagnóstico do teste:', tunnel.lastHealthError, tunnel.diagnostics);
  throw error;
} finally {
  await Promise.all([host.leave(), guest.leave()]);
  tunnel.stop(); server.closeAllConnections(); server.close();
}
