const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, powerSaveBlocker, dialog, clipboard, desktopCapturer, safeStorage } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { pathToFileURL } = require('node:url');
const { randomBytes } = require('node:crypto');
const MAX_CLIP = 64 * 1024 * 1024;
const localClipName = /^coringa-[\dTZ.-]+-[a-f0-9]{12}\.webm$/;
let window, tray, service, roomClient, sharedServer, tunnel, updates, blocker, quitting = false, origin;
let status = { running: false, count: 0 };
let sharingScreen = false;
let capturingClip = false;
const testing = process.env.CORINGA_TEST === '1';
if (testing) app.setPath('userData', process.env.CORINGA_TEST_PROFILE || path.join(app.getPath('temp'), 'coringa-test'));
if (!testing && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { window?.show(); window?.focus(); });
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  const isAppPage = url => url?.split('#', 1)[0] === origin + '/';
  const trusted = event => event.sender === window?.webContents && isAppPage(event.senderFrame?.url);
  const show = () => { if (window.isMinimized()) window.restore(); window.show(); window.focus(); };
  function refreshTray() {
    if (quitting || !tray || tray.isDestroyed()) return;
    tray.setToolTip(sharingScreen ? 'Coringa: compartilhando tela' : status.running ? `Coringa: câmera ativa · ${status.count} risadas` : 'Coringa: câmera desligada');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: status.running ? `Câmera ativa · ${status.count} risadas` : 'Câmera desligada', enabled: false },
      { label: 'Abrir Coringa', click: show },
      { label: 'Parar de compartilhar tela', enabled: sharingScreen, click: () => window.webContents.send('coringa:command', 'stop-screen') },
      { label: 'Parar captura privada', enabled: capturingClip, click: () => window.webContents.send('coringa:command', 'stop-clip') },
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
    const teamSessionFile = path.join(app.getPath('userData'), 'team-session.bin');
    service = await startLocalServer({ port: testing ? 0 : 39177, microphone: true }); origin = service.url;
    window = new BrowserWindow({ width: 1160, height: 960, minWidth: 410, minHeight: 650, title: 'Coringa', backgroundColor: '#121319', icon: path.join(__dirname, 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    window.removeMenu();
    const isOwnOrigin = value => { try { return new URL(value).origin === origin; } catch { return false; } };
    window.webContents.session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) =>
      webContents === window.webContents && isOwnOrigin(requestingOrigin) &&
      (permission === 'display-capture' || permission === 'media' && details.isMainFrame !== false &&
        ['video', 'audio'].includes(details.mediaType)));
    window.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
      callback(webContents === window.webContents && isOwnOrigin(details.requestingUrl) &&
        (permission === 'display-capture' || permission === 'media' && details.isMainFrame !== false &&
          details.mediaTypes?.length === 1 && ['video', 'audio'].includes(details.mediaTypes[0])));
    });
    window.webContents.session.setDisplayMediaRequestHandler(async (request, callback) => {
      if (request.frame !== window.webContents.mainFrame || !isOwnOrigin(request.securityOrigin) ||
          !request.userGesture || !request.videoRequested) {
        callback({});
        return;
      }
      let selected;
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
        const choices = sources.map(source => ({
          label: `${source.id.startsWith('screen:') ? 'Tela' : 'Janela'} · ${source.name.replaceAll('&', '&&')}`,
          click: () => { selected = source; },
        }));
        const picker = Menu.buildFromTemplate([...choices, { type: 'separator' }, { label: 'Cancelar' }]);
        await new Promise(resolve => picker.popup({ window, callback: resolve }));
      } catch {}
      callback(selected ? { video: selected, ...(request.audioRequested && process.platform === 'win32' ? { audio: 'loopback' } : {}) } : {});
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => { if (!isAppPage(url)) event.preventDefault(); });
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
    ipcMain.handle('coringa:team-connect', async (event, value) => {
      if (!trusted(event)) throw new Error('Origem não permitida.');
      const result = await roomClient.connectTeam(value);
      if (!roomClient.teamSession) return result;
      try {
        const { server, token } = roomClient.teamSession;
        const encrypted = await safeStorage.encryptStringAsync(JSON.stringify({ server, token }));
        const temp = teamSessionFile + '.tmp';
        await fs.writeFile(temp, encrypted, { mode: 0o600 });
        await fs.rename(temp, teamSessionFile);
        return result;
      } catch {
        return { ...result, sessionWarning: 'O Windows não conseguiu salvar esta sessão. Você pode precisar entrar novamente.' };
      }
    });
    ipcMain.handle('coringa:team-resume', async event => {
      if (!trusted(event)) throw new Error('Origem não permitida.');
      let saved;
      try {
        const encrypted = await fs.readFile(teamSessionFile);
        saved = JSON.parse((await safeStorage.decryptStringAsync(encrypted)).result);
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw new Error('Não foi possível abrir a sessão salva. Entre novamente.');
      }
      try { return await roomClient.resumeTeam(saved); }
      catch (error) {
        if (![401, 403].includes(error.status)) throw new Error('Sem conexão para recuperar a sessão salva. Tentando novamente.');
        await fs.rm(teamSessionFile, { force: true });
        return null;
      }
    });
    ipcMain.handle('coringa:team-account', (event, value) => {
      if (!trusted(event)) throw new Error('Origem não permitida.');
      return roomClient.teamAction('accounts', 'POST', value);
    });
    ipcMain.handle('coringa:team-servers', (event, value) => {
      if (trusted(event)) return roomClient.teamAction('servers', value === undefined ? 'GET' : 'POST', value);
    });
    ipcMain.handle('coringa:team-join', (event, code) => {
      if (trusted(event)) return roomClient.joinChannel(code);
    });
    ipcMain.handle('coringa:team-logout', async event => {
      if (!trusted(event)) return;
      try { await fs.rm(teamSessionFile, { force: true }); }
      finally { await roomClient.logout(); }
    });
    ipcMain.on('coringa:clip-state', (event, value) => {
      if (!trusted(event) || typeof value !== 'boolean') return;
      capturingClip = value;
      window.setTitle(value ? 'Coringa · Captura privada ativa' : 'Coringa');
      refreshTray();
    });
    const clipsFolder = testing && process.env.CORINGA_TEST_CLIP_FOLDER || path.join(app.getPath('videos'), 'Coringa');
    async function cloudClip(id, connection, signal = AbortSignal.timeout(240_000)) {
      if (!connection || typeof id !== 'string' || !/^[\w-]{6,128}$/.test(id)) throw new Error('Clipe inválido.');
      const response = await fetch(connection.server + '/team/clips/' + id, {
        headers: { Authorization: 'Bearer ' + connection.token }, redirect: 'error', signal,
      });
      if (!response.ok || !response.body) throw new Error('Não foi possível abrir este clipe do Drive.');
      return response;
    }
    let previewController;
    ipcMain.handle('coringa:clip-preview', async (event, id) => {
      if (!trusted(event)) throw new Error('Origem não permitida.');
      previewController?.abort();
      const controller = new AbortController();
      previewController = controller;
      const connection = roomClient.teamAccount;
      try {
        const response = await cloudClip(id, connection, AbortSignal.any([controller.signal, AbortSignal.timeout(240_000)]));
        const parts = [];
        let length = 0;
        for await (const part of Readable.fromWeb(response.body)) {
          length += part.length;
          if (length > MAX_CLIP) throw new Error('O clipe excede o limite de reprodução.');
          parts.push(part);
        }
        if (roomClient.teamAccount !== connection) throw new Error('A sessão da equipe foi encerrada.');
        return Buffer.concat(parts, length);
      } finally {
        if (previewController === controller) previewController = undefined;
      }
    });
    ipcMain.handle('coringa:clip-local-list', async event => {
      if (!trusted(event)) throw new Error('Origem não permitida.');
      const entries = await fs.readdir(clipsFolder, { withFileTypes: true }).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      return entries.filter(entry => entry.isFile() && localClipName.test(entry.name))
        .map(entry => entry.name).sort().reverse();
    });
    ipcMain.handle('coringa:clip-local-preview', async (event, name) => {
      if (!trusted(event) || typeof name !== 'string' || !localClipName.test(name)) throw new Error('Clipe inválido.');
      const file = path.join(clipsFolder, name);
      const entry = await fs.lstat(file);
      if (!entry.isFile() || entry.size > MAX_CLIP) throw new Error('Não foi possível abrir este clipe do PC.');
      const bytes = await fs.readFile(file);
      if (bytes.length > MAX_CLIP) throw new Error('O clipe excede o limite de reprodução.');
      return bytes;
    });
    ipcMain.handle('coringa:clip-save', async (event, bytes, destination) => {
      if (!trusted(event) || !['drive', 'local'].includes(destination) || Object.prototype.toString.call(bytes) !== '[object ArrayBuffer]' || bytes.byteLength > MAX_CLIP || bytes.byteLength < 4) throw new Error('Clipe inválido.');
      if (destination === 'drive') {
        if (!roomClient.teamAccount) throw new Error('Entre com sua conta.');
        const { server, token } = roomClient.teamAccount;
        const response = await fetch(server + '/team/clips', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'video/webm' }, body: bytes, redirect: 'error', signal: AbortSignal.timeout(245_000) })
          .catch(() => { throw new Error('Sem conexão para enviar o clipe. Tente novamente ou use Salvar no PC.'); });
        if (response.status === 401) throw new Error('Entre novamente em Servidores para salvar no Drive.');
        if (!response.ok) throw new Error('O Drive não recebeu o clipe. Use Salvar no PC ou tente novamente.');
        return 'drive';
      }
      await fs.mkdir(clipsFolder, { recursive: true });
      const name = 'coringa-' + new Date().toISOString().replaceAll(':', '-') + '-' + randomBytes(6).toString('hex') + '.webm';
      const file = path.join(clipsFolder, name);
      const temp = file + '.part';
      try {
        await fs.writeFile(temp, Buffer.from(bytes), { flag: 'wx' });
        await fs.rename(temp, file);
      } catch (error) {
        if (error.code !== 'EEXIST') await fs.rm(temp, { force: true });
        throw error;
      }
      return 'local';
    });
    ipcMain.handle('coringa:clip-list', (event, cursor) => {
      if (!trusted(event) || cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 1024)) throw new Error('Origem ou página inválida.');
      return roomClient.teamAction('clips' + (cursor ? '?page=' + encodeURIComponent(cursor) : ''), 'GET');
    });
    ipcMain.handle('coringa:clip-select', (event, id) => {
      if (!trusted(event) || !/^[\w-]{6,128}$/.test(id)) throw new Error('Clipe inválido.');
      return roomClient.teamAction('clips/' + id + '/select', 'POST');
    });
    ipcMain.handle('coringa:clip-download', async (event, id) => {
      if (!trusted(event) || !/^[\w-]{6,128}$/.test(id) || !roomClient.teamAccount) throw new Error('Clipe inválido.');
      const connection = roomClient.teamAccount;
      const result = await dialog.showSaveDialog(window, { defaultPath: 'coringa-clipe.webm', filters: [{ name: 'Vídeo WebM', extensions: ['webm'] }] });
      if (result.canceled || roomClient.teamAccount !== connection) return false;
      const response = await cloudClip(id, connection);
      const temp = result.filePath + '.coringa-part';
      try {
        await pipeline(Readable.fromWeb(response.body), createWriteStream(temp, { flags: 'wx' }));
        await fs.rename(temp, result.filePath);
      } catch (error) {
        if (error.code !== 'EEXIST') await fs.rm(temp, { force: true });
        throw error;
      }
      return true;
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
    ipcMain.on('coringa:media-open', event => {
      if (!trusted(event)) return;
      roomClient.openMedia(
        data => { if (!quitting && !window.isDestroyed()) window.webContents.send('coringa:media-frame', data); },
        () => { if (!quitting && !window.isDestroyed()) window.webContents.send('coringa:media-closed'); },
      );
    });
    ipcMain.handle('coringa:media-send', (event, kind, image) => {
      if (!trusted(event) || !['camera', 'screen', 'screen-audio'].includes(kind) || image !== null && (typeof image !== 'string' || image.length > 131_095)) return false;
      if (kind === 'screen-audio' && (typeof image !== 'string' || image.length !== 2560)) return false;
      return roomClient.sendMedia(kind, image);
    });
    ipcMain.on('coringa:screen-state', (event, sharing) => {
      if (!trusted(event) || typeof sharing !== 'boolean') return;
      sharingScreen = sharing;
      refreshTray();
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
