import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';

const fallback = new dns.Resolver({ timeout: 1500, tries: 2 });
fallback.setServers(['1.1.1.1', '1.0.0.1']);
const addresses = new Map();
export function lookup(hostname, options, callback) {
  const cached = addresses.get(hostname);
  const done = address => options.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4);
  if (cached && cached.expires > Date.now()) return done(cached.address);
  dns.lookup(hostname, options, (error, address, family) => {
    if (!error || !hostname.endsWith('.trycloudflare.com') || !['ENOTFOUND', 'EAI_AGAIN'].includes(error.code)) return callback(error, address, family);
    // App-only fallback for newly created lobby domains. Never changes system DNS.
    fallback.resolve4(hostname, (resolveError, results) => {
      if (resolveError || !results.length) return callback(error);
      addresses.set(hostname, { address: results[0], expires: Date.now() + 60_000 });
      done(results[0]);
    });
  });
}
export function requestJSON(value, { method = 'GET', headers = {}, body, timeout = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return reject(new Error('Protocolo inválido.'));
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, { method, headers: { ...headers, ...(body === undefined ? {} : { 'Content-Length': Buffer.byteLength(body) }) }, lookup, signal: AbortSignal.timeout(timeout) }, response => {
      let length = 0; const chunks = [];
      response.on('data', chunk => {
        length += chunk.length;
        if (length > 3 * 1024 * 1024) { response.destroy(new Error('Resposta do lobby muito grande.')); return; }
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try { resolve({ status: response.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()) }); }
        catch { reject(new Error('O servidor não retornou um placar válido.')); }
      });
    });
    request.on('error', reject);
    request.end(body);
  });
}
