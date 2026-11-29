import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const { startUpdates } = createRequire(import.meta.url)('../desktop/updates.cjs');
test('atualização baixa automaticamente e espera sair, sem interromper a call', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'coringa-updates-'));
  t.after(async () => {
    if (path.dirname(path.resolve(directory)) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith('coringa-updates-')) await rm(directory, { recursive: true, force: true });
  });
  await writeFile(path.join(directory, 'app-update.yml'), 'provider: github');
  const app = new EventEmitter(); app.isPackaged = true; let quits = 0; app.quit = () => quits++;
  const updater = new EventEmitter(); updater.checkForUpdates = async () => { updater.emit('checking-for-update'); updater.emit('update-available'); };
  const messages = [];
  const updates = startUpdates({ app, updater, resourcesPath: directory, notify: value => messages.push(value), schedule: () => ({ unref() {} }) });
  assert.equal(updater.autoDownload, true); assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updates.status().state, 'downloading');
  updater.emit('update-downloaded'); assert.equal(updates.status().state, 'ready');
  assert.equal(quits, 0); assert.match(messages.at(-1).message, /quando você sair/);
});
