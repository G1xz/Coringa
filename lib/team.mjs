import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
const hashPassword = promisify(scrypt);
const random = bytes => randomBytes(bytes).toString('hex');

export function openTeam(file) {
  let data = { code: random(8), round: 0, accounts: {} };
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const room = { round: data.round, updatedAt: Date.now(), members: new Map() };
  for (const account of Object.values(data.accounts)) {
    const { id, token, name, count, admin } = account;
    room.members.set(id, { id, token, name, count, active: false, lastSeen: 0 });
    if (admin) room.hostId = id;
  }
  function save() {
    data.round = room.round;
    for (const account of Object.values(data.accounts)) {
      const member = room.members.get(account.id);
      Object.assign(account, { count: member.count, name: member.name, token: member.token });
    }
    writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 });
    renameSync(file + '.tmp', file);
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
    room.members.set(id, { id, token, name: name.trim(), count: 0, active: false, lastSeen: 0 });
    if (admin) room.hostId = id;
    save();
  }
  const dummySalt = random(16);
  const attempts = new Map();
  async function login({ user, password }, onReplace) {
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
    onReplace(member);
    member.token = random(24);
    member.lastSeen = now;
    member.active = false;
    save();
    return { code: data.code, id: member.id, token: member.token, name: member.name, count: member.count, round: room.round, canReset: account.admin };
  }
  return { code: data.code, room, create, login, save };
}
