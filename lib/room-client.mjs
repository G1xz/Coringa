import { requestJSON } from './http-json.mjs';
export class RoomClient {
  constructor({ sessions = [], onChange = () => {} } = {}) {
    this.connection = null; this.onChange = onChange; this.sessions = new Map();
    for (const entry of Array.isArray(sessions) ? sessions.slice(-30) : []) {
      if (typeof entry?.server === 'string' && /^[a-f0-9]{16}$/.test(entry.code) && /^[a-f0-9]{24}$/.test(entry.id) && /^[a-f0-9]{48}$/.test(entry.token) && Number.isSafeInteger(entry.count) && entry.count >= 0) this.sessions.set(entry.server + '/' + entry.code, entry);
    }
  }
  save() { this.onChange([...this.sessions.values()].slice(-30)); }
  async call(path, method = 'GET', body, connection = this.connection) {
    const response = await requestJSON(connection.server + path, {
      method, headers: { 'Content-Type': 'application/json', ...(connection.token ? { Authorization: `Bearer ${connection.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = response.data;
    if (response.status < 200 || response.status >= 300) {
      const error = new Error(result.error || 'Servidor indisponível.'); error.status = response.status; throw error;
    }
    return result;
  }
  async connect({ server, code, name, create }) {
    if (this.connection) throw new Error('Saia da sala atual primeiro.');
    const url = new URL(server);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Informe somente o endereço HTTP/HTTPS do servidor, sem caminho.');
    if (!create && !/^[a-f0-9]{16}$/.test(code)) throw new Error('Código de sala inválido.');
    const connection = { server: url.origin };
    const health = await this.call('/health', 'GET', undefined, connection);
    if (!health.features?.includes('rename') || !health.features?.includes('cameras')) throw new Error('O anfitrião precisa atualizar o Coringa e criar um novo lobby para nomes e câmeras.');
    const previous = !create && this.sessions.get(connection.server + '/' + code);
    if (previous) {
      try {
        const snapshot = await this.call(`/rooms/${code}`, 'GET', undefined, previous);
        const member = snapshot.members.find(m => m.id === previous.id);
        if (member) {
          const count = Math.max(previous.count, member.count);
          await this.call(`/rooms/${code}/members/${previous.id}`, 'PUT', { count, active: false, name }, previous);
          this.connection = { ...previous, count, name }; this.sessions.set(connection.server + '/' + code, this.connection); this.save();
          return { code, id: previous.id, count };
        }
      } catch (error) { if (![401, 404].includes(error.status)) throw error; }
    }
    const credentials = await this.call(create ? '/rooms' : `/rooms/${code}/join`, 'POST', { name }, connection);
    this.connection = { ...connection, ...credentials, count: 0, name };
    this.sessions.set(connection.server + '/' + credentials.code, this.connection); this.save();
    return { code: credentials.code, id: credentials.id, count: 0 };
  }
  async sync(count, active, name = this.connection?.name) {
    if (!this.connection) return null;
    const { code, id } = this.connection;
    if (count >= this.connection.count && (count !== this.connection.count || name !== this.connection.name)) {
      this.connection.count = count; this.connection.name = name; this.save();
    }
    await this.call(`/rooms/${code}/members/${id}`, 'PUT', { count, active, name });
    return this.call(`/rooms/${code}`);
  }
  async camera(image) {
    if (!this.connection) return null;
    const { code, id } = this.connection;
    return this.call(`/rooms/${code}/members/${id}/camera`, image ? 'POST' : 'DELETE', image ? { image } : undefined);
  }
  async cameras() {
    if (!this.connection) return null;
    return this.call(`/rooms/${this.connection.code}/cameras`);
  }
  async leave() {
    if (!this.connection) return;
    const previous = this.connection; this.connection = null;
    try { await this.call(`/rooms/${previous.code}/members/${previous.id}`, 'DELETE', undefined, previous); } catch {}
  }
}
