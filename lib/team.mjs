import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
const hashPassword = promisify(scrypt);
const random = bytes => randomBytes(bytes).toString('hex');
const validTitle = value => typeof value === 'string' && value.trim().length > 0 &&
  value.trim().length <= 40 && !/[\u0000-\u001f\u007f]/.test(value);

export function openTeam(file) {
  let data = { code: random(8), round: 0, accounts: {} };
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const room = { code: data.code, round: data.round, updatedAt: Date.now(), members: new Map() };
  const servers = new Map();
  const rooms = new Map([[data.code, room]]);
  const accounts = new Map();
  for (const account of Object.values(data.accounts)) {
    const { id, token, name, count, admin } = account;
    accounts.set(id, account);
    room.members.set(id, { id, token, name, count, active: false, lastSeen: 0 });
    if (admin) room.hostId = id;
  }
  for (const [code, saved] of Object.entries(data.servers ?? {})) {
    servers.set(code, { name: saved.name, channel: saved.channel });
    rooms.set(code, {
      code, hostId: saved.hostId, round: saved.round, updatedAt: Date.now(),
      members: new Map(Object.entries(saved.scores).filter(([id]) => accounts.has(id)).map(([id, count]) =>
        [id, { id, name: accounts.get(id).name, count, active: false, lastSeen: 0 }])),
    });
  }
  function flush() {
    data.servers = Object.fromEntries([...servers].map(([code, server]) => {
      const channel = rooms.get(code);
      const scores = Object.fromEntries([...channel.members].map(([id, member]) => [id, member.count]));
      return [code, { ...server, hostId: channel.hostId, round: channel.round, scores }];
    }));
    writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 });
    renameSync(file + '.tmp', file);
  }
  function save() {
    data.round = room.round;
    for (const account of Object.values(data.accounts)) {
      const member = room.members.get(account.id);
      Object.assign(account, { count: member.count, name: member.name, token: member.token });
    }
    flush();
  }
  async function create({ user, name, password, admin = false }) {
    if (typeof user !== 'string' || !/^[a-z0-9][a-z0-9_-]{2,23}$/.test(user) || ['constructor', 'prototype', '__proto__'].includes(user) ||
        typeof name !== 'string' || !name.trim() || name.trim().length > 24 ||
        typeof password !== 'string' || password.length < 12 || password.length > 128) throw new Error('Use um usuário válido, apelido e senha de pelo menos 12 caracteres.');
    const salt = random(16);
    const hash = (await hashPassword(password, salt, 64)).toString('hex');
    if (Object.hasOwn(data.accounts, user)) throw new Error('Este usuário já existe.');
    if (room.members.size >= 50 || admin && room.hostId) throw new Error('Limite de contas atingido.');
    const id = random(12), token = random(24);
    data.accounts[user] = { id, token, name: name.trim(), count: 0, admin, hash, salt };
    accounts.set(id, data.accounts[user]);
    room.members.set(id, { id, token, name: name.trim(), count: 0, active: false, lastSeen: 0 });
    if (admin) room.hostId = id;
    save();
  }
  const dummySalt = random(16);
  const attempts = new Map();
  function leaveChannel(account, onReplace) {
    const previous = account.directory ? rooms.get(account.channel) : room;
    const member = previous?.members.get(account.id);
    if (member) {
      onReplace(previous, member);
      member.active = false;
      member.lastSeen = 0;
    }
    delete account.channel;
    delete account.channelToken;
  }
  async function login({ user, password, directory }, onReplace) {
    if (typeof user !== 'string' || user.length > 24 || typeof password !== 'string' || password.length > 128) return null;
    const account = Object.hasOwn(data.accounts, user) && data.accounts[user];
    const key = account ? user : '';
    const now = Date.now();
    const bucket = attempts.get(key);
    if (bucket && now < bucket.until && bucket.count >= 8) return null;
    const current = bucket && now < bucket.until ? bucket : { until: now + 60_000, count: 0 };
    current.count++;
    attempts.set(key, current);
    const hash = await hashPassword(password, account?.salt || dummySalt, 64);
    if (!account || !timingSafeEqual(hash, Buffer.from(account.hash, 'hex'))) return null;
    attempts.delete(key);
    const member = room.members.get(account.id);
    leaveChannel(account, onReplace);
    member.token = random(24);
    account.directory = directory === true;
    if (!account.directory) member.lastSeen = now;
    save();
    if (account.directory) return { id: member.id, token: member.token, name: member.name, admin: account.admin };
    return { code: data.code, id: member.id, token: member.token, name: member.name, count: member.count, round: room.round, canReset: account.admin };
  }
  function listServers() {
    return [{ code: data.code, name: 'Equipe', channel: 'Geral' },
      ...[...servers].map(([code, server]) => ({ code, ...server }))];
  }
  function createServer(owner, { name, channel }) {
    if (!validTitle(name) || !validTitle(channel)) throw new Error('Informe um nome e um canal de até 40 caracteres.');
    if (servers.size >= 100) throw new Error('Limite de servidores atingido.');
    const code = random(8);
    const server = { name: name.trim(), channel: channel.trim() };
    servers.set(code, server);
    rooms.set(code, { code, hostId: owner.id, round: 0, members: new Map(), updatedAt: Date.now() });
    try { save(); }
    catch (error) { rooms.delete(code); servers.delete(code); throw error; }
    return { code, ...server };
  }
  function joinChannel(code, profile, onReplace) {
    const channel = rooms.get(code);
    if (!channel) return null;
    const account = accounts.get(profile.id);
    if (!account.directory) throw new Error('Entre novamente para abrir a lista de servidores.');
    leaveChannel(account, onReplace);
    let member = channel.members.get(profile.id);
    if (!member) {
      member = { id: profile.id, name: profile.name, count: 0 };
      channel.members.set(member.id, member);
    }
    Object.assign(member, { name: profile.name, active: false, lastSeen: Date.now() });
    account.channel = code;
    account.channelToken = random(24);
    save();
    return { code, id: member.id, token: account.channelToken, name: member.name, count: member.count,
      round: channel.round, canReset: member.id === channel.hostId };
  }
  function roomToken(code, id) {
    const account = accounts.get(id);
    if (!account.directory) return code === data.code ? room.members.get(id).token : undefined;
    return account.channel === code ? account.channelToken : undefined;
  }
  function leave(member, onReplace) {
    const account = accounts.get(member.id);
    leaveChannel(account, onReplace);
    if (!account.directory) room.members.get(member.id).token = random(24);
    save();
  }
  function rename(member) {
    for (const channel of rooms.values()) {
      const existing = channel.members.get(member.id);
      if (existing) existing.name = member.name;
    }
  }
  function logout(profile, onReplace) {
    const account = accounts.get(profile.id);
    leaveChannel(account, onReplace);
    profile.token = random(24);
    save();
  }
  return { code: data.code, room, rooms, create, login, save, listServers, createServer, joinChannel, roomToken, leave, rename, logout };
}
