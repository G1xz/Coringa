import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openTeam } from '../lib/team.mjs';
import { createRoomServer } from '../lib/room-server.mjs';
import { WebSocket } from 'ws';

test('contas entram sem convite, preservam placar e perdem a sessão ao sair', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'coringa-team-'));
  const file = join(dir, 'team.json');
  const team = openTeam(file);
  await team.create({ user: 'gui', name: 'Gui', password: 'senha-de-teste-1', admin: true });
  const server = createRoomServer({ team });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(file); await rmdir(dir); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, method = 'GET', data, token) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: data && JSON.stringify(data) });
  assert.equal((await call('/rooms', 'POST', { name: 'Outro' })).status, 403);
  assert.equal((await call('/team/login', 'POST', { user: 'gui', password: 'errada' })).status, 401);
  const admin = await (await call('/team/login', 'POST', { user: 'gui', password: 'senha-de-teste-1' })).json();
  const newUser = { user: 'bia', name: 'Bia', password: 'senha-de-teste-2' };
  assert.equal((await call('/team/accounts', 'POST', newUser)).status, 403);
  assert.equal((await call('/team/accounts', 'POST', newUser, admin.token)).status, 201);
  const guest = await (await call('/team/login', 'POST', newUser)).json();
  assert.equal(guest.code, admin.code);
  assert.equal((await call(`/rooms/${guest.code}/members/${guest.id}`, 'PUT', { count: 4, active: true, round: 0 }, guest.token)).status, 200);
  assert.equal(openTeam(file).room.members.get(guest.id).count, 4);
  assert.equal((await call('/team/clips', 'GET', null, guest.token)).status, 503);
  assert.equal((await call(`/rooms/${guest.code}/members/${guest.id}`, 'DELETE', null, guest.token)).status, 200);
  assert.equal((await call(`/rooms/${guest.code}`, 'GET', null, guest.token)).status, 401);
});

test('contas escolhem canais persistentes com placares e mídia isolados', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'coringa-directory-'));
  const file = join(dir, 'team.json');
  const team = openTeam(file);
  const password = 'senha-de-teste-1';
  await team.create({ user: 'gui', name: 'Gui', password, admin: true });
  await team.create({ user: 'bia', name: 'Bia', password });
  const server = createRoomServer({ team });
  let capture;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    capture?.terminate();
    await new Promise(resolve => server.close(resolve));
    await rm(file);
    await rmdir(dir);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(path, method, token, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }
  const authenticate = async (user, directory = true) =>
    (await call('/team/login', 'POST', null, { user, password, directory })).data;
  const gui = await authenticate('gui');
  const bia = await authenticate('bia');
  assert.equal(gui.code, undefined);
  assert.equal((await call('/team/servers', 'GET')).status, 401);
  assert.equal((await call('/rooms/' + team.code, 'GET', gui.token)).status, 401);
  const created = await call('/team/servers', 'POST', bia.token, { name: 'O jogo', channel: 'Testes' });
  assert.equal(created.status, 201, 'Qualquer conta pode criar um servidor.');
  const { code } = created.data;
  const list = await call('/team/servers', 'GET', gui.token);
  assert.deepEqual(list.data.servers, [
    { code: team.code, name: 'Equipe', channel: 'Geral' },
    { code, name: 'O jogo', channel: 'Testes' },
  ]);
  const joinChannel = async (channel, account) => {
    const result = await call('/team/channels/' + channel + '/join', 'POST', account.token, {});
    assert.equal(result.status, 200);
    return result.data;
  };
  const owner = await joinChannel(code, bia);
  const guest = await joinChannel(code, gui);
  assert.notEqual(owner.token, bia.token);
  assert.equal(owner.canReset, true);
  assert.equal(guest.canReset, false);
  const room = '/rooms/' + code;
  const memberPath = (channel, member) => `/rooms/${channel}/members/${member.id}`;
  assert.equal((await call(room + '/reset', 'POST', guest.token, { round: 0 })).status, 403);
  assert.equal((await call(memberPath(code, guest), 'PUT', guest.token, { count: 7, active: true })).status, 200);
  assert.equal((await call('/team/clips', 'GET', gui.token)).status, 503);
  capture = new WebSocket(base.replace('http:', 'ws:') + room + '/media', {
    headers: { Authorization: 'Bearer ' + guest.token },
  });
  await new Promise((resolve, reject) => { capture.once('open', resolve); capture.once('error', reject); });
  const disconnected = new Promise(resolve => capture.once('close', resolve));
  const general = await joinChannel(team.code, gui);
  await disconnected;
  assert.equal(general.count, 0);
  assert.equal((await call(room, 'GET', guest.token)).status, 401);
  assert.equal((await call(room, 'GET', general.token)).status, 401);
  const previousChannel = await call(room, 'GET', owner.token);
  assert.equal(previousChannel.data.members.find(member => member.id === gui.id).online, false);
  assert.equal((await joinChannel(code, gui)).count, 7);
  assert.equal(openTeam(file).rooms.get(code).members.get(gui.id).count, 7);
  assert.equal((await call('/team/session', 'DELETE', gui.token)).status, 200);
  assert.equal((await call('/team/servers', 'GET', gui.token)).status, 401);
  const legacy = await authenticate('gui', false);
  assert.equal(legacy.code, team.code);
  assert.equal((await call('/rooms/' + team.code, 'GET', legacy.token)).status, 200);
  const singleServer = createRoomServer({ team, primaryServer: code });
  await new Promise(resolve => singleServer.listen(0, '127.0.0.1', resolve));
  try {
    const url = 'http://127.0.0.1:' + singleServer.address().port;
    const headers = { Authorization: 'Bearer ' + bia.token, 'Content-Type': 'application/json' };
    const directory = await fetch(url + '/team/servers', { headers });
    assert.deepEqual(await directory.json(), { servers: [created.data], canCreate: false });
    const hidden = await fetch(url + '/team/channels/' + team.code + '/join', { method: 'POST', headers, body: '{}' });
    assert.equal(hidden.status, 404);
    const create = await fetch(url + '/team/servers', { method: 'POST', headers, body: JSON.stringify({ name: 'Outro', channel: 'Geral' }) });
    assert.equal(create.status, 403);
  } finally { await new Promise(resolve => singleServer.close(resolve)); }
});
