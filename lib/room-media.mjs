import { WebSocket, WebSocketServer } from 'ws';
import { validCameraFrame, CAMERA_TTL } from './camera-frame.mjs';

export function relayRoomMedia(server, rooms, authenticate, now) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 132_000, perMessageDeflate: false });
  function send(socket, message) {
    if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 256_000) socket.send(message);
  }
  function publish(room, member, kind, image) {
    if (kind === 'camera') {
      member.image = image;
      member.cameraAt = image ? now() : 0;
    } else member.screen = image ? { image, at: now() } : null;
    const message = JSON.stringify({ id: member.id, kind, image });
    for (const participant of room.members.values()) {
      if (participant !== member && participant.socket) send(participant.socket, message);
    }
  }
  function disconnect(room, member) {
    member.socket?.close();
    member.socket = null;
    publish(room, member, 'camera', null);
    publish(room, member, 'screen', null);
  }
  server.on('upgrade', (request, stream, head) => {
    const match = /^\/rooms\/([a-f0-9]{16})\/media$/.exec(request.url || '');
    const room = match && rooms.get(match[1]);
    const member = room && authenticate(room, request);
    if (!member) {
      stream.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, stream, head, socket => {
      disconnect(room, member);
      member.socket = socket;
      socket.on('error', () => socket.terminate());
      socket.on('close', () => {
        if (member.socket === socket) disconnect(room, member);
      });
      for (const participant of room.members.values()) {
        if (participant === member) continue;
        if (participant.image && now() - participant.cameraAt < CAMERA_TTL) {
          send(socket, JSON.stringify({ id: participant.id, kind: 'camera', image: participant.image }));
        }
        if (participant.screen && now() - participant.screen.at < CAMERA_TTL) {
          send(socket, JSON.stringify({ id: participant.id, kind: 'screen', image: participant.screen.image }));
        }
      }
      const lastFrame = { camera: -Infinity, screen: -Infinity };
      let audioCredit = 6, audioTime = now();
      socket.on('message', data => {
        if (member.socket !== socket) return;
        let frame;
        try { frame = JSON.parse(data.toString()); } catch { return; }
        const kind = frame?.kind;
        if (kind === 'screen-audio') {
          const time = now();
          audioCredit = Math.min(6, audioCredit + Math.max(0, time - audioTime) / 20);
          audioTime = time;
          if (!member.screen || time - member.screen.at >= CAMERA_TTL || audioCredit < 1 ||
              typeof frame.samples !== 'string' || !/^[a-zA-Z0-9+/]{2560}$/.test(frame.samples)) return;
          audioCredit--;
          const packet = JSON.stringify({ id: member.id, kind, samples: frame.samples });
          for (const participant of room.members.values()) {
            if (participant !== member && participant.socket) send(participant.socket, packet);
          }
          return;
        }
        if (kind !== 'camera' && kind !== 'screen') return;
        if (frame.image === null) {
          if (kind === 'camera' ? member.image : member.screen) publish(room, member, kind, null);
          return;
        }
        if (now() - lastFrame[kind] < (kind === 'camera' ? 60 : 120)) return;
        lastFrame[kind] = now();
        if (validCameraFrame(frame.image, kind === 'screen')) publish(room, member, kind, frame.image);
      });
    });
  });
  const timer = setInterval(() => {
    for (const socket of sockets.clients) {
      if (socket.awaitingPong) socket.terminate();
      else {
        socket.awaitingPong = true;
        socket.once('pong', () => { socket.awaitingPong = false; });
        if (socket.readyState === WebSocket.OPEN) socket.ping();
      }
    }
  }, 15_000);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return { publish, disconnect };
}
