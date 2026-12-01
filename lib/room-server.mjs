import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { validCameraFrame, CAMERA_TTL } from './camera-frame.mjs';
import { relayRoomMedia } from './room-media.mjs';

const random = size => randomBytes(size).toString('hex');
const validName = name => typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 24;
function authenticate(room, request, tokenFor = member => member.token) {
  const token = request.headers.authorization?.replace(/^Bearer /, '') || '';
  if (!/^[a-f0-9]{48}$/.test(token)) return undefined;
  const provided = Buffer.from(token);
  return [...room.members.values()].find(member => {
    const expected = tokenFor(member);
    return expected && timingSafeEqual(provided, Buffer.from(expected));
  });
}
function scoreboard(code, room, member, now) {
  const members = [...room.members.values()].map(m => ({
    id: m.id, name: m.name, count: m.count, active: m.active,
    lastSeen: m.lastSeen, online: now - m.lastSeen < 15_000,
  }));
  members.sort((a, b) => b.count - a.count);
  return { code, round: room.round, canReset: member.id === room.hostId, members };
}
export function createRoomServer({ roomTTL = 24 * 60 * 60_000, maxRooms = 1000, now = Date.now, team, clips, primaryServer } = {}) {
  const primary = primaryServer && team?.listServers().find(server => server.code === primaryServer);
  if (primaryServer && !primary) throw new Error('CORINGA_PRIMARY_SERVER não corresponde a um servidor da equipe.');
  const rooms = team?.rooms ?? new Map();
  const authenticateRoom = team ? (room, req) => authenticate(room, req, member => team.roomToken(room.code, member.id)) : authenticate;
  const rate = new Map();
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    for (const [code, room] of rooms) {
      if (team || now() - room.updatedAt <= roomTTL) continue;
      for (const member of room.members.values()) media.disconnect(room, member);
      rooms.delete(code);
    }
    if (req.method === 'GET' && req.url === '/health') return json(200, { ready: true, features: ['rename', 'cameras', 'resume', 'live-media', 'screen-audio', ...(team ? ['team', 'server-directory'] : []), ...(clips ? ['clips'] : []), ...(primary ? ['single-server'] : [])] });
    const address = req.socket.remoteAddress;
    const previous = rate.get(address);
    const bucket = previous && now() - previous.start < 60_000 ? previous : { start: now(), count: 0 };
    rate.set(address, bucket);
    if (++bucket.count > 6000) return json(429, { error: 'Muitas requisições. Aguarde um minuto.' });
    if (rate.size > 5000) for (const [key, value] of rate) if (now() - value.start > 60_000) rate.delete(key);
    let body = {};
    try {
      if (team && req.url?.startsWith('/team/clips')) {
        const member = authenticate(team.room, req);
        if (!member) return json(401, { error: 'Entre na sala da equipe.' });
        if (!clips) return json(503, { error: 'Google Drive ainda não conectado.' });
        return await clips.handle(req, res, member, member.id === team.room.hostId, json);
      }
      if (['POST', 'PUT'].includes(req.method)) {
        if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'Use JSON.' });
        let bytes = 0, chunks = [];
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > (req.url?.endsWith('/camera') ? 48_000 : 2048)) return json(413, { error: 'Mensagem muito grande.' });
          chunks.push(chunk);
        }
        body = JSON.parse(Buffer.concat(chunks).toString());
        if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'Mensagem inválida.' });
      }
      if (team && req.method === 'POST' && req.url === '/team/login') {
        const result = await team.login(body, media.disconnect);
        return result ? json(200, result) : json(401, { error: 'Usuário ou senha inválidos. Aguarde um minuto se tentou várias vezes.' });
      }
      const join = /^\/team\/channels\/([a-f0-9]{16})\/join$/.exec(req.url || '');
      if (team && (req.url === '/team/servers' || req.url === '/team/session' || join)) {
        const account = authenticate(team.room, req);
        if (!account) return json(401, { error: 'Entre com sua conta para acessar os servidores.' });
        if (req.url === '/team/servers' && req.method === 'GET') return json(200, { servers: primary ? [primary] : team.listServers(), canCreate: !primary });
        if (req.url === '/team/servers' && req.method === 'POST') {
          if (primary) return json(403, { error: 'A equipe usa um servidor único.' });
          try { return json(201, team.createServer(account, body)); }
          catch (error) { return json(400, { error: error.message }); }
        }
        if (join && req.method === 'POST') {
          if (primary && join[1] !== primary.code) return json(404, { error: 'Canal não encontrado.' });
          const result = team.joinChannel(join[1], account, media.disconnect);
          return result ? json(200, result) : json(404, { error: 'Canal não encontrado.' });
        }
        if (req.url === '/team/session' && req.method === 'DELETE') {
          team.logout(account, media.disconnect);
          return json(200, { ok: true });
        }
        if (req.url === '/team/session' && req.method === 'GET') {
          return json(200, { id: account.id, name: account.name, admin: account.id === team.room.hostId,
            directory: true, liveMedia: true, screenAudio: true, cloudClips: !!clips });
        }
        return json(405, { error: 'Ação não permitida.' });
      }
      if (team && req.method === 'POST' && req.url === '/team/accounts') {
        if (authenticate(team.room, req)?.id !== team.room.hostId || !team.room.hostId) return json(403, { error: 'Somente o administrador cria contas.' });
        try { await team.create({ user: body.user, name: body.name, password: body.password }); }
        catch (error) { return json(400, { error: error.message }); }
        return json(201, { ok: true });
      }
      if (req.method === 'POST' && req.url === '/rooms') {
        if (team) return json(403, { error: 'Use a conta da equipe para entrar.' });
        if (!validName(body.name)) return json(400, { error: 'Apelido inválido.' });
        if (rooms.size >= maxRooms) return json(503, { error: 'Servidor de salas cheio.' });
        const code = random(8), id = random(12), token = random(24);
        rooms.set(code, { hostId: id, round: 0, updatedAt: now(), members: new Map([[id, { id, token, name: body.name.trim(), count: 0, active: false, lastSeen: now() }]]) });
        return json(201, { code, id, token, round: 0, canReset: true });
      }
      const match = /^\/rooms\/([a-f0-9]{16})(?:\/(join|members|cameras|reset)(?:\/([a-f0-9]{24})(?:\/(camera))?)?)?$/.exec(req.url || '');
      if (!match) return json(404, { error: 'Rota não encontrada.' });
      const [, code, action, id, cameraAction] = match, room = rooms.get(code);
      if (!room) return json(404, { error: 'Sala não encontrada ou expirada.' });
      if (req.method === 'POST' && action === 'join' && !id) {
        if (team) return json(403, { error: 'Use a conta da equipe para entrar.' });
        if (!validName(body.name)) return json(400, { error: 'Apelido inválido.' });
        if (room.members.size >= 50) return json(409, { error: 'Sala cheia (50 participantes).' });
        const memberId = random(12), token = random(24);
        room.members.set(memberId, { id: memberId, token, name: body.name.trim(), count: 0, active: false, lastSeen: now() });
        room.updatedAt = now(); return json(201, { code, id: memberId, token, round: room.round, canReset: false });
      }
      const member = authenticateRoom(room, req);
      if (!member) return json(401, { error: 'Participante não autorizado.' });
      if (req.method === 'GET' && !action) {
        return json(200, scoreboard(code, room, member, now()));
      }
      if (req.method === 'POST' && action === 'reset' && !id) {
        if (member.id !== room.hostId) return json(403, { error: 'Só o anfitrião pode zerar o placar.' });
        if (body.round === room.round) {
          room.round++;
          room.updatedAt = now();
          for (const participant of room.members.values()) participant.count = 0;
          if (team) team.save();
        }
        return json(200, scoreboard(code, room, member, now()));
      }
      if (req.method === 'GET' && action === 'cameras' && !id) {
        return json(200, { members: [...room.members.values()].map(m => ({ id: m.id, name: m.name, image: m.active && now() - m.lastSeen < 15_000 && now() - (m.cameraAt || 0) < CAMERA_TTL ? m.image || null : null })) });
      }
      if (action === 'members' && id === member.id && cameraAction === 'camera') {
        if (req.method === 'DELETE') { media.publish(room, member, 'camera', null); return json(200, { ok: true }); }
        if (req.method === 'POST') {
          if (!validCameraFrame(body.image)) return json(400, { error: 'Prévia de câmera inválida.' });
          media.publish(room, member, 'camera', body.image);
          return json(200, { ok: true });
        }
        return json(405, { error: 'Ação de câmera inválida.' });
      }
      if (req.method === 'PUT' && action === 'members' && id === member.id && !cameraAction) {
        const currentRound = (body.round ?? 0) === room.round;
        if (!Number.isSafeInteger(body.count) || body.count < 0 || currentRound && body.count < member.count || body.count > 1_000_000 || typeof body.active !== 'boolean') return json(400, { error: 'Contagem inválida.' });
        const oldName = member.name, oldCount = member.count;
        if (body.name !== undefined) {
          if (!validName(body.name)) return json(400, { error: 'Apelido inválido.' });
          member.name = body.name.trim();
        }
        if (currentRound) member.count = body.count;
        if (team && (oldName !== member.name || oldCount !== member.count)) {
          if (oldName !== member.name) team.rename(member);
          team.save();
        }
        member.active = body.active; member.lastSeen = now(); room.updatedAt = now();
        if (!member.active && member.image) media.publish(room, member, 'camera', null);
        return json(200, { ok: true });
      }
      if (req.method === 'DELETE' && action === 'members' && id === member.id) {
        if (team) {
          team.leave(member, media.disconnect);
          return json(200, { ok: true });
        }
        media.disconnect(room, member);
        member.active = false; member.lastSeen = now() - 15_001;
        return json(200, { ok: true });
      }
      return json(403, { error: 'Ação não permitida.' });
    } catch {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      return json(req.url?.startsWith('/team/clips') ? 502 : 400, { error: req.url?.startsWith('/team/clips') ? 'O Google Drive não concluiu a operação.' : 'Mensagem inválida.' });
    }
  });
  server.requestTimeout = clips ? 250_000 : 10_000;
  const media = relayRoomMedia(server, rooms, authenticateRoom, now);
  return server;
}
