import test from 'node:test';
import assert from 'node:assert/strict';
import { createInvite, parseInvite } from '../lib/invite.mjs';
test('convite carrega endereço e código, sem credenciais individuais', () => {
  const room = { server: 'https://example.trycloudflare.com', code: '1234567890abcdef' };
  const invite = createInvite(room);
  assert.match(invite, /^CORINGA1\.[\w-]+$/);
  assert.deepEqual(parseInvite(`  ${invite}\n`), room);
});
test('convites inválidos, protocolos e endereços com credenciais são rejeitados', () => {
  for (const value of ['CORINGA1.', 'qualquer coisa', 'CORINGA1.abc', 'CORINGA1.' + 'a'.repeat(3000)]) assert.throws(() => parseInvite(value), /Convite inválido/);
  for (const server of ['file:///tmp', 'javascript:alert(1)', 'https://user:secret@example.com', 'https://example.com/private']) assert.throws(() => createInvite({ server, code: '1234567890abcdef' }));
});
