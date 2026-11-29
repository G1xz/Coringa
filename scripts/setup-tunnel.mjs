import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const directory = new URL('../vendor/', import.meta.url);
const target = new URL('cloudflared.exe', directory);
const revision = '2026.11.2';
const expected = '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113';
const digest = data => createHash('sha256').update(data).digest('hex');
await mkdir(directory, { recursive: true });
let installed = false;
try { installed = digest(await readFile(target)) === expected; } catch {}
if (!installed) {
  console.log('Baixando conector de lobby online (~56 MB)…');
  const response = await fetch(`https://github.com/cloudflare/cloudflared/releases/download/${revision}/cloudflared-windows-amd64.exe`, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Download falhou: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (digest(data) !== expected) throw new Error('Checksum do conector incorreto. Arquivo não instalado.');
  const temporary = new URL('cloudflared.exe.tmp', directory);
  await writeFile(temporary, data); await rm(target, { force: true }); await rename(temporary, target);
}
const license = await fetch(`https://raw.githubusercontent.com/cloudflare/cloudflared/${revision}/LICENSE`, { signal: AbortSignal.timeout(15000) });
if (!license.ok) throw new Error('Não foi possível obter a licença do conector.');
await writeFile(new URL('CLOUDFLARED-LICENSE', directory), await license.text());
console.log('Conector de lobby online verificado e pronto.');
