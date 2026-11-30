import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
export const MAX_CLIP = 64 * 1024 * 1024;
const api = 'https://www.googleapis.com/drive/v3/files';
const fields = 'id,name,createdTime,size,appProperties';

export function driveClips({ clientId, clientSecret, refreshToken, folderId }) {
  let token, expires = 0, renewing, uploads = 0;
  const busy = new Set();
  async function accessToken() {
    if (Date.now() < expires) return token;
    renewing ??= (async () => {
      const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.timeout(15_000),
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
      });
      if (!response.ok) throw new Error('Autorização do Google Drive indisponível.');
      const data = await response.json();
      token = data.access_token; expires = Date.now() + (data.expires_in - 60) * 1000;
      return token;
    })().finally(() => { renewing = null; });
    return renewing;
  }
  async function request(url, options = {}) {
    const response = await fetch(url, {
      ...options, redirect: 'error', signal: options.signal || AbortSignal.timeout(20_000),
      headers: { Authorization: 'Bearer ' + await accessToken(), ...options.headers },
    });
    if (!response.ok) throw new Error('Google Drive respondeu ' + response.status + '.');
    return response;
  }
  return {
    async handle(req, res, member, admin, json) {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/team/clips' && req.method === 'POST') {
        const size = Number(req.headers['content-length']);
        if (req.headers['content-type'] !== 'video/webm' || !Number.isSafeInteger(size) || size < 4 || size > MAX_CLIP) return json(413, { error: 'Use um clipe WebM de até 64 MiB.' });
        if (uploads >= 3 || busy.has(member.id)) return json(429, { error: 'Já há envios em andamento.' });
        uploads++; busy.add(member.id);
        try {
          const name = 'coringa-' + new Date().toISOString().replaceAll(':', '-') + '.webm';
          const metadata = { name, mimeType: 'video/webm', appProperties: { coringaOwner: member.id }, ...(folderId ? { parents: [folderId] } : {}) };
          const start = await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=' + encodeURIComponent(fields), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'video/webm', 'X-Upload-Content-Length': String(size) },
            body: JSON.stringify(metadata),
          });
          const location = new URL(start.headers.get('location'));
          if (location.origin !== 'https://www.googleapis.com') throw new Error('Destino de upload inválido.');
          let seen = 0, header = Buffer.alloc(0);
          const source = new Transform({ transform(chunk, _encoding, callback) {
            seen += chunk.length;
            if (seen > size) return callback(new Error('Clipe excede o tamanho informado.'));
            if (header.length >= 4) return callback(null, chunk);
            const initial = Buffer.concat([header, chunk]);
            if (initial.length < 4) { header = initial; return callback(); }
            if (initial.readUInt32BE() !== 0x1a45dfa3) return callback(new Error('Cabeçalho WebM inválido.'));
            header = initial.subarray(0, 4);
            callback(null, initial);
          }});
          const pumping = pipeline(req, source);
          pumping.catch(() => {});
          const response = await request(location, {
            method: 'PUT', headers: { 'Content-Type': 'video/webm', 'Content-Length': String(size) },
            body: Readable.toWeb(source), duplex: 'half', signal: AbortSignal.timeout(240_000),
          });
          await pumping;
          return json(201, await response.json());
        } finally { uploads--; busy.delete(member.id); }
      }
      if (url.pathname === '/team/clips' && req.method === 'GET') {
        const owner = `appProperties has { key='coringaOwner' and value='${member.id}' }`;
        const selected = "appProperties has { key='coringaEditorial' and value='yes' }";
        const query = new URLSearchParams({ q: 'trashed = false and (' + owner + (admin ? ' or ' + selected : '') + ')', fields: 'nextPageToken,files(' + fields + ')', orderBy: 'createdTime desc', pageSize: '50' });
        const next = url.searchParams.get('page');
        if (next) query.set('pageToken', next);
        const reply = await request(api + '?' + query);
        const data = await reply.json();
        return json(200, { next: data.nextPageToken, files: data.files.map(file => ({ id: file.id, name: file.name, size: file.size, selected: file.appProperties.coringaEditorial === 'yes', mine: file.appProperties.coringaOwner === member.id })) });
      }
      const match = /^\/team\/clips\/([\w-]{6,128})(\/select)?$/.exec(url.pathname);
      if (!match) return json(404, { error: 'Clipe não encontrado.' });
      const endpoint = api + '/' + match[1];
      // Check access from Drive metadata for both listing and direct download.
      const info = await (await request(endpoint + '?fields=' + encodeURIComponent(fields))).json();
      const mine = info.appProperties?.coringaOwner === member.id;
      if (!mine && !(admin && info.appProperties?.coringaEditorial === 'yes')) return json(404, { error: 'Clipe não encontrado.' });
      if (match[2] && req.method === 'POST' && mine) {
        await request(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appProperties: { coringaOwner: member.id, coringaEditorial: 'yes' } }) });
        return json(200, { ok: true });
      }
      if (!match[2] && req.method === 'GET') {
        const video = await request(endpoint + '?alt=media', { signal: AbortSignal.timeout(240_000) });
        res.writeHead(200, { 'Content-Type': 'video/webm', 'Content-Disposition': 'attachment', ...(video.headers.has('content-length') ? { 'Content-Length': video.headers.get('content-length') } : {}) });
        await pipeline(Readable.fromWeb(video.body), res);
        return;
      }
      return json(405, { error: 'Ação indisponível.' });
    },
  };
}
