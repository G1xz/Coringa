const fs = require('node:fs');
const path = require('node:path');
function startUpdates({ app, resourcesPath, notify, testing = false, updater: injected, schedule = setInterval }) {
  let status = { state: 'portable', message: 'Use o instalador para receber atualizações automáticas.' };
  const emit = (state, message) => { status = { state, message }; notify(status); };
  if (testing || !app.isPackaged || !fs.existsSync(path.join(resourcesPath, 'app-update.yml'))) return { status: () => status, check: async () => status };
  const updater = injected || require('electron-updater').autoUpdater;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.allowPrerelease = false;
  updater.logger = { info() {}, warn() {}, error() {}, debug() {} };
  updater.on('checking-for-update', () => emit('checking', 'Verificando atualizações…'));
  updater.on('update-available', () => emit('downloading', 'Atualização encontrada. Baixando em segundo plano…'));
  updater.on('download-progress', progress => emit('downloading', `Baixando atualização: ${Math.round(progress.percent)}%`));
  updater.on('update-not-available', () => emit('current', 'Coringa atualizado.'));
  updater.on('update-downloaded', () => emit('ready', 'Atualização pronta. Será instalada quando você sair do Coringa.'));
  updater.on('error', () => emit('error', 'Não foi possível verificar atualizações. Tentaremos novamente.'));
  const check = async () => {
    if (['downloading', 'ready', 'checking'].includes(status.state)) return status;
    try { await updater.checkForUpdates(); } catch { emit('error', 'Não foi possível verificar atualizações. Tentaremos novamente.'); }
    return status;
  };
  check();
  const timer = schedule(check, 6 * 60 * 60 * 1000); timer.unref?.();
  app.on('before-quit', () => clearInterval(timer));
  return { status: () => status, check };
}
module.exports = { startUpdates };
