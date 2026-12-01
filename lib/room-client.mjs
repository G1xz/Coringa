import { lookup, requestJSON } from './http-json.mjs';
import { WebSocket } from 'ws';
function teamServer(server) {
  const url = new URL(server);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Use o endereço HTTPS da equipe.');
  return url.origin;
}
export class RoomClient {
  constructor({ sessions = [], onChange = () => {} } = {}) {
    this.connection = null; this.teamSession = null; this.onChange = onChange; this.sessions = new Map();
    for (const entry of Array.isArray(sessions) ? sessions.slice(-30) : []) {
      if (typeof entry?.server === 'string' && /^[a-f0-9]{16}$/.test(entry.code) && /^[a-f0-9]{24}$/.test(entry.id) && /^[a-f0-9]{48}$/.test(entry.token) && Number.isSafeInteger(entry.count) && entry.count >= 0) this.sessions.set(entry.server + '/' + entry.code, entry);
    }
  }
  save() { this.onChange([...this.sessions.values()].slice(-30)); }
  acceptScoreboard(snapshot, connection) {
    const round = snapshot.round ?? 0;
    if (round > (connection.round ?? 0)) {
      connection.round = round;
      connection.count = snapshot.members.find(member => member.id === connection.id)?.count ?? 0;
      this.save();
    }
    return snapshot;
  }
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
    if (this.connection || this.teamSession) throw new Error('Saia da sessão atual primeiro.');
    const url = new URL(server);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Informe somente o endereço HTTP/HTTPS do servidor, sem caminho.');
    if (!create && !/^[a-f0-9]{16}$/.test(code)) throw new Error('Código de sala inválido.');
    const connection = { server: url.origin };
    const health = await this.call('/health', 'GET', undefined, connection);
    const liveMedia = health.features?.includes('live-media') === true;
    if (!health.features?.includes('rename') || !health.features?.includes('cameras')) throw new Error('O anfitrião precisa atualizar o Coringa e criar um novo lobby para nomes e câmeras.');
    const previous = !create && this.sessions.get(connection.server + '/' + code);
    if (previous) {
      try {
        const snapshot = await this.call(`/rooms/${code}`, 'GET', undefined, previous);
        const member = snapshot.members.find(m => m.id === previous.id);
        if (member) {
          const round = snapshot.round ?? 0;
          const count = (previous.round ?? 0) === round ? Math.max(previous.count, member.count) : member.count;
          await this.call(`/rooms/${code}/members/${previous.id}`, 'PUT', { count, active: false, name, round }, previous);
          this.connection = { ...previous, count, name, round }; this.sessions.set(connection.server + '/' + code, this.connection); this.save();
          return { code, id: previous.id, count, round, canReset: snapshot.canReset === true, liveMedia, screenAudio: health.features?.includes('screen-audio') };
        }
      } catch (error) { if (![401, 404].includes(error.status)) throw error; }
    }
    const credentials = await this.call(create ? '/rooms' : `/rooms/${code}/join`, 'POST', { name }, connection);
    this.connection = { ...connection, ...credentials, count: 0, name };
    this.sessions.set(connection.server + '/' + credentials.code, this.connection); this.save();
    return { code: credentials.code, id: credentials.id, count: 0, round: credentials.round ?? 0, canReset: credentials.canReset === true, liveMedia, screenAudio: health.features?.includes('screen-audio') };
  }
  async connectTeam({ server, user, password }) {
    if (this.connection || this.teamSession) throw new Error('Saia da sessão atual primeiro.');
    const endpoint = { server: teamServer(server) };
    const health = await this.call('/health', 'GET', undefined, endpoint);
    const directory = health.features?.includes('server-directory') === true;
    const credentials = await this.call('/team/login', 'POST', { user, password, directory }, endpoint);
    const session = { ...credentials, ...endpoint, team: true, screenAudio: health.features?.includes('screen-audio') === true };
    if (directory) this.teamSession = session;
    else this.connection = session;
    const { token, ...profile } = credentials;
    return { ...profile, directory, liveMedia: true, screenAudio: session.screenAudio, cloudClips: health.features?.includes('clips') === true };
  }
  async resumeTeam({ server, token }) {
    if (this.connection || this.teamSession) return null;
    if (typeof token !== 'string' || !/^[a-f0-9]{48}$/.test(token)) return null;
    const endpoint = { server: teamServer(server), token };
    const profile = await this.call('/team/session', 'GET', undefined, endpoint);
    if (!profile.directory || this.connection || this.teamSession) return null;
    this.teamSession = { ...profile, ...endpoint, team: true };
    return profile;
  }
  get teamAccount() { return this.teamSession ?? (this.connection?.team ? this.connection : null); }
  async teamAction(path, method, body) {
    const account = this.teamAccount;
    if (!account) throw new Error('Entre com sua conta.');
    return this.call('/team/' + path, method, body, account);
  }
  async joinChannel(code) {
    const account = this.teamSession;
    if (!account || !/^[a-f0-9]{16}$/.test(code)) throw new Error('Canal inválido.');
    const { token, ...channel } = await this.call('/team/channels/' + code + '/join', 'POST', {}, account);
    if (this.teamSession !== account) throw new Error('A sessão da equipe foi encerrada.');
    this.closeMedia();
    this.connection = { ...channel, token, server: account.server, team: true };
    return { ...channel, liveMedia: true, screenAudio: account.screenAudio };
  }
  async sync(count, active, name = this.connection?.name, round = this.connection?.round ?? 0) {
    const connection = this.connection;
    if (!connection) return null;
    const { code, id } = connection;
    if (round === (connection.round ?? 0) && count >= connection.count && (count !== connection.count || name !== connection.name)) {
      connection.count = count; connection.name = name; this.save();
    }
    await this.call(`/rooms/${code}/members/${id}`, 'PUT', { count, active, name, round }, connection);
    return this.acceptScoreboard(await this.call(`/rooms/${code}`, 'GET', undefined, connection), connection);
  }
  async resetScoreboard(round) {
    const connection = this.connection;
    if (!connection) return null;
    const snapshot = await this.call(`/rooms/${connection.code}/reset`, 'POST', { round }, connection);
    return this.acceptScoreboard(snapshot, connection);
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
  openMedia(onFrame, onClose) {
    const connection = this.connection;
    if (!connection || this.mediaSocket) return;
    const url = new URL(`/rooms/${connection.code}/media`, connection.server);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url, {
      headers: { Authorization: `Bearer ${connection.token}` },
      lookup, handshakeTimeout: 5000, maxPayload: 132_000, perMessageDeflate: false,
    });
    this.mediaSocket = socket;
    socket.on('error', () => socket.terminate());
    socket.on('message', message => {
      if (this.mediaSocket === socket) onFrame(message.toString());
    });
    socket.on('close', () => {
      if (this.mediaSocket !== socket) return;
      this.mediaSocket = null;
      onClose();
    });
  }
  sendMedia(kind, image) {
    const socket = this.mediaSocket;
    if (socket?.readyState !== WebSocket.OPEN) return false;
    if (image !== null && socket.bufferedAmount >= 128_000) return false;
    socket.send(JSON.stringify(kind === 'screen-audio' ? { kind, samples: image } : { kind, image }));
    return true;
  }
  closeMedia() {
    const socket = this.mediaSocket;
    this.mediaSocket = null;
    socket?.terminate();
  }
  async leave() {
    this.closeMedia();
    if (!this.connection) return;
    const previous = this.connection; this.connection = null;
    try { await this.call(`/rooms/${previous.code}/members/${previous.id}`, 'DELETE', undefined, previous); } catch {}
  }
  async logout() {
    if (!this.teamSession) return this.leave();
    const account = this.teamSession;
    this.teamSession = null;
    this.connection = null;
    this.closeMedia();
    try { await this.call('/team/session', 'DELETE', undefined, account); } catch {}
  }
}
