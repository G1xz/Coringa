const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, powerSaveBlocker, dialog, clipboard } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
let window, tray, service, roomClient, sharedServer, tunnel, updates, blocker, quitting = false, origin;
let status = { running: false, count: 0 };
const testing = process.env.CORINGA_TEST === '1';
if (testing) app.setPath('userData', process.env.CORINGA_TEST_PROFILE || path.join(app.getPath('temp'), 'coringa-test'));
if (!testing && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { window?.show(); window?.focus(); });
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  const trusted = event => event.sender === window?.webContents && event.senderFrame?.url === origin + '/';
  const show = () => { if (window.isMinimized()) window.restore(); window.show(); window.focus(); };
  function refreshTray() {
    if (quitting || !tray || tray.isDestroyed()) return;
    tray.setToolTip(status.running ? `Coringa: câmera ativa · ${status.count} risadas` : 'Coringa: câmera desligada');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: status.running ? `Câmera ativa · ${status.count} risadas` : 'Câmera desligada', enabled: false },
      { label: 'Abrir Coringa', click: show },
      { label: 'Pausar e desligar câmera', enabled: status.running, click: () => window.webContents.send('coringa:command', 'pause') },
      { type: 'separator' }, { label: 'Sair do Coringa', click: () => app.quit() },
    ]));
  }
  app.whenReady().then(async () => {
    const { startLocalServer } = await import(pathToFileURL(path.join(__dirname, '../server.mjs')).href);
    const { RoomClient } = await import(pathToFileURL(path.join(__dirname, '../lib/room-client.mjs')).href);
    const sessionsFile = path.join(app.getPath('userData'), 'lobby-sessions.json');
    let sessions = [], writing = Promise.resolve();
    try { sessions = JSON.parse(await fs.readFile(sessionsFile, 'utf8')); } catch {}
    roomClient = new RoomClient({ sessions, onChange: value => {
      writing = writing.catch(() => {}).then(async () => {
        await fs.writeFile(sessionsFile + '.tmp', JSON.stringify(value));
        await fs.rename(sessionsFile + '.tmp', sessionsFile);
      }).catch(() => {});
    } });
    service = await startLocalServer({ port: testing ? 0 : 39177 }); origin = service.url;
    window = new BrowserWindow({ width: 1160, height: 960, minWidth: 410, minHeight: 650, title: 'Coringa', backgroundColor: '#101310', icon: path.join(__dirname, 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    window.removeMenu();
    const isOwnOrigin = value => { try { return new URL(value).origin === origin; } catch { return false; } };
    window.webContents.session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) =>
      webContents === window.webContents && permission === 'media' && isOwnOrigin(requestingOrigin) && details.mediaType === 'video');
    window.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
      callback(webContents === window.webContents && permission === 'media' && isOwnOrigin(details.requestingUrl) && details.mediaTypes?.length > 0 && details.mediaTypes.every(type => type === 'video'));
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => { if (url !== origin + '/') event.preventDefault(); });
    window.on('close', event => {
      if (!quitting) { event.preventDefault(); window.hide(); }
    });
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')));
    tray.on('double-click', show); tray.on('click', show); refreshTray();
    ipcMain.on('coringa:state', (event, value) => {
      if (quitting || !trusted(event) || typeof value?.running !== 'boolean' || !Number.isSafeInteger(value.count) || value.count < 0) return;
      status = { running: value.running, count: value.count };
      if (status.running && blocker === undefined) blocker = powerSaveBlocker.start('prevent-app-suspension');
      if (!status.running && blocker !== undefined) { powerSaveBlocker.stop(blocker); blocker = undefined; }
      refreshTray();
    });
    ipcMain.on('coringa:quit', event => { if (trusted(event)) app.quit(); });
    ipcMain.on('coringa:minimize', event => { if (trusted(event)) window.minimize(); });
    ipcMain.on('coringa:close-window', event => { if (trusted(event)) window.close(); });
    ipcMain.handle('coringa:update-status', event => { if (trusted(event)) return updates?.status(); });
    ipcMain.handle('coringa:update-check', event => { if (trusted(event)) return updates?.check(); });
    ipcMain.handle('coringa:room-connect', (event, value) => {
      if (!trusted(event)) throw new Error('Origem não permitida.');
      return roomClient.connect(value);
    });
    ipcMain.handle('coringa:room-sync', (event, count, active, name, round) => {
      if (!trusted(event) || !Number.isSafeInteger(count) || count < 0 || typeof active !== 'boolean' || name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 24)) throw new Error('Mensagem inválida.');
      if (round !== undefined && (!Number.isSafeInteger(round) || round < 0)) throw new Error('Rodada inválida.');
      return roomClient.sync(count, active, name, round);
    });
    ipcMain.handle('coringa:room-reset', (event, round) => {
      if (!trusted(event) || !Number.isSafeInteger(round) || round < 0) throw new Error('Rodada inválida.');
      return roomClient.resetScoreboard(round);
    });
    ipcMain.handle('coringa:room-camera', (event, image) => {
      if (!trusted(event) || image !== null && (typeof image !== 'string' || image.length > 44_000)) throw new Error('Prévia inválida.');
      return roomClient.camera(image);
    });
    ipcMain.handle('coringa:room-cameras', event => {
      if (!trusted(event)) throw new Error('Origem não permitida.');
      return roomClient.cameras();
    });
    ipcMain.handle('coringa:room-leave', event => { if (trusted(event)) return roomClient.leave(); });
    ipcMain.handle('coringa:room-online', async event => {
      if (!trusted(event)) throw new Error('Origem não permitida.');
      if (testing && process.env.CORINGA_TEST_LOBBY_URL) return { server: process.env.CORINGA_TEST_LOBBY_URL };
      if (!sharedServer) {
        const { createRoomServer } = await import(pathToFileURL(path.join(__dirname, '../lib/room-server.mjs')).href);
        const candidate = createRoomServer();
        await new Promise((resolve, reject) => { candidate.once('error', reject); candidate.listen(0, '127.0.0.1', resolve); });
        sharedServer = candidate;
      }
      if (!tunnel) {
        const { QuickTunnel } = await import(pathToFileURL(path.join(__dirname, '../lib/quick-tunnel.mjs')).href);
        tunnel = new QuickTunnel({
          executable: app.isPackaged ? path.join(process.resourcesPath, 'cloudflared.exe') : path.join(__dirname, '../vendor/cloudflared.exe'),
          directory: path.join(app.getPath('userData'), 'lobby'),
          onExit: () => {
            if (!quitting) { roomClient.leave(); window.webContents.send('coringa:command', 'lobby-disconnected'); }
          },
        });
      }
      return { server: await tunnel.start(sharedServer.address().port) };
    });
    ipcMain.handle('coringa:copy-invite', async (event, value) => {
      if (!trusted(event) || typeof value !== 'string') throw new Error('Convite inválido.');
      const { parseInvite } = await import(pathToFileURL(path.join(__dirname, '../lib/invite.mjs')).href);
      parseInvite(value);
      if (!testing) clipboard.writeText(value);
      return true;
    });
    ipcMain.handle('coringa:room-host', async event => {
      if (!trusted(event)) throw new Error('Origem não permitida.');
      if (!sharedServer) {
        const { createRoomServer } = await import(pathToFileURL(path.join(__dirname, '../lib/room-server.mjs')).href);
        const candidate = createRoomServer();
        await new Promise((resolve, reject) => { candidate.once('error', reject); candidate.listen(testing ? 0 : 3210, testing ? '127.0.0.1' : '0.0.0.0', resolve); });
        sharedServer = candidate;
      }
      const hostedPort = sharedServer.address().port;
      const addresses = Object.values(os.networkInterfaces()).flat().filter(info => info.family === 'IPv4' && !info.internal).map(info => `http://${info.address}:${hostedPort}`);
      return { server: `http://localhost:${hostedPort}`, addresses };
    });
    await window.loadURL(origin + '/');
    updates = require('./updates.cjs').startUpdates({ app, resourcesPath: process.resourcesPath, testing, notify: value => { if (!quitting) window.webContents.send('coringa:update', value); } });
    window.webContents.send('coringa:update', updates.status());
  }).catch(error => { dialog.showErrorBox('Não foi possível abrir o Coringa', error.message); app.quit(); });
  app.on('before-quit', () => {
    quitting = true;
    if (blocker !== undefined) powerSaveBlocker.stop(blocker);
    roomClient?.leave(); tunnel?.stop(); service?.server.close(); sharedServer?.close();
  });
  app.on('will-quit', () => { if (tray && !tray.isDestroyed()) tray.destroy(); });
  app.on('window-all-closed', () => {});
}
