export function validateServer(server) {
  const url = new URL(server);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Endereço de servidor inválido.');
  return url.origin;
}
export function createInvite({ server, code }) {
  if (!/^[a-f0-9]{16}$/.test(code)) throw new Error('Código de lobby inválido.');
  const data = JSON.stringify({ server: validateServer(server), code });
  return 'CORINGA1.' + btoa(data).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export function parseInvite(value) {
  try {
    const trimmed = value.trim();
    if (trimmed.length > 2048 || !/^CORINGA1\.[A-Za-z0-9_-]+$/.test(trimmed)) throw new Error();
    const encoded = trimmed.slice(9).replaceAll('-', '+').replaceAll('_', '/');
    const result = JSON.parse(atob(encoded));
    if (!result || !/^[a-f0-9]{16}$/.test(result.code)) throw new Error();
    return { server: validateServer(result.server), code: result.code };
  } catch { throw new Error('Convite inválido. Copie o convite completo que começa com CORINGA1.'); }
}
