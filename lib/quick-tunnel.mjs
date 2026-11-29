import { spawn } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { requestJSON } from './http-json.mjs';

export class QuickTunnel {
  constructor({ executable, directory, onExit = () => {} }) {
    Object.assign(this, { executable, directory, onExit });
    this.child = null; this.url = null; this.pending = null;
  }
  start(port) {
    if (this.url && this.child?.exitCode === null) return Promise.resolve(this.url);
    if (this.pending) return this.pending;
    this.pending = this.launch(port).finally(() => { this.pending = null; });
    return this.pending;
  }
  async launch(port) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Porta de lobby inválida.');
    await access(this.executable);
    await mkdir(this.directory, { recursive: true });
    const config = path.join(this.directory, 'quick-tunnel.yml');
    await writeFile(config, '{}\n');
    const child = spawn(this.executable, ['tunnel', '--config', config, '--no-autoupdate', '--url', `http://127.0.0.1:${port}`, '--protocol', 'http2', '--metrics', '127.0.0.1:0'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    this.diagnostics = ''; this.lastHealthError = '';
    const record = chunk => { this.diagnostics = (this.diagnostics + chunk.toString()).slice(-8000); };
    child.stdout.on('data', record); child.stderr.on('data', record);
    child.on('close', () => {
      if (this.child !== child) return;
      this.child = null; this.url = null; this.onExit();
    });
    let buffer = '';
    try {
      const url = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('O lobby online demorou demais para abrir. Tente novamente.')), 45_000);
        const cleanup = () => { clearTimeout(timeout); child.stdout.off('data', data); child.stderr.off('data', data); child.off('error', error); child.off('close', closed); };
        const data = chunk => {
          buffer = (buffer + chunk.toString()).slice(-16000);
          const match = buffer.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/);
          if (match) { cleanup(); resolve(match[0]); }
        };
        const error = () => { cleanup(); reject(new Error('Não foi possível iniciar o conector de lobby.')); };
        const closed = () => { cleanup(); reject(new Error('O conector de lobby encerrou antes de conectar.')); };
        child.stdout.on('data', data); child.stderr.on('data', data); child.once('error', error); child.once('close', closed);
      });
      // Keep draining output after discovering the URL so the connector cannot block.
      child.stdout.resume(); child.stderr.resume();
      for (let attempt = 0; attempt < 30; attempt++) {
        if (this.child !== child || child.exitCode !== null) throw new Error('O conector de lobby foi encerrado.');
        try {
          const response = await requestJSON(url + '/health', { timeout: 4000 });
          if (response.status === 200 && response.data.ready === true) { this.url = url; return url; }
          this.lastHealthError = `HTTP ${response.status}`;
        } catch (error) { this.lastHealthError = `${error.message} ${error.cause?.code || ''}`; }
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      throw new Error('O lobby ainda não está acessível pela internet. Confira a conexão e tente novamente.');
    } catch (error) {
      this.stop(); throw error;
    }
  }
  stop() {
    const child = this.child;
    this.child = null; this.url = null;
    child?.kill();
  }
}
