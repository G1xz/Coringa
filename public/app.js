import { createVision } from '/vision.js';
import { setupRoom } from '/room.js';
import { setupClips } from '/clips.js';
import { FacialExpression, EpisodeCounter } from '/detector.mjs';

const $ = id => document.getElementById(id);
const storageKey = 'coringa.placar.facial.v1';
let participants = [];
try {
  const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (Array.isArray(saved)) participants = saved.filter(p => typeof p.name === 'string' && p.name.length <= 24 && Number.isSafeInteger(p.count) && p.count >= 0).slice(0, 200);
} catch { /* Storage can be unavailable in private browsers. */ }
let currentName = '';
try { currentName = (localStorage.getItem('coringa.apelido.v1') || '').trim().slice(0, 24); } catch {}
$('name').value = currentName;
let count = 0;
let elapsed = 0;
let startedAt = 0;
let state = 'idle';
let generation = 0;
let stream, vision, frameId;
let lastFrame = -1, lastVideo = -1;
let expression = new FacialExpression();
let detector = new EpisodeCounter();

function persist() {
  try { localStorage.setItem(storageKey, JSON.stringify(participants)); }
  catch { $('hint').textContent = 'O navegador não permitiu salvar o placar. Exporte antes de sair.'; }
}
function renderRanking() {
  const sorted = [...participants].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  $('ranking').replaceChildren();
  $('empty-ranking').hidden = sorted.length > 0;
  for (const [index, person] of sorted.entries()) {
    const row = document.createElement('li');
    const rank = document.createElement('span'); rank.className = 'rank'; rank.textContent = String(index + 1).padStart(2, '0');
    const avatar = document.createElement('span'); avatar.className = 'avatar'; avatar.textContent = person.name.slice(0, 1).toUpperCase();
    const name = document.createElement('span'); name.className = 'participant'; name.textContent = person.name;
    const total = document.createElement('strong'); total.textContent = person.count;
    const unit = document.createElement('small'); unit.textContent = person.count === 1 ? 'risada' : 'risadas'; total.append(unit);
    row.append(rank, avatar, name, total); $('ranking').append(row);
  }
}
function setState(next) {
  state = next;
  const running = next === 'running', loading = next === 'loading';
  $('start').disabled = loading;
  $('start').textContent = loading ? 'Preparando câmera…' : running ? 'Ⅱ  Pausar contagem' : count ? '◉  Continuar contando ↗' : '◉  Começar a contar ↗';
  $('status').textContent = loading ? 'Preparando' : running ? 'Observando' : count ? 'Pausado' : 'Em espera';
  for (const id of ['device', 'reset']) $(id).disabled = running || loading;
  window.coringaDesktop?.reportState({ running, count });
  room.stateChanged();
}
function applyName() {
  const name = $('name').value.trim();
  if (!name) { $('name-message').textContent = 'Digite seu apelido para começar.'; $('name').focus(); return false; }
  $('name').value = name;
  if (name !== currentName) {
    const previous = participants.find(person => person.name === currentName || !currentName && person.name === 'Você');
    const target = participants.find(person => person.name === name);
    if (previous && previous !== target) {
      if (target) { target.count = Math.min(Number.MAX_SAFE_INTEGER, target.count + previous.count); participants = participants.filter(person => person !== previous); }
      else previous.name = name;
    }
    currentName = name; renderRanking(); persist();
    room.stateChanged();
  }
  try { localStorage.setItem('coringa.apelido.v1', name); } catch {}
  $('name-message').textContent = 'Apelido salvo. Você pode mudar mesmo durante a contagem.';
  return true;
}
function sensitivity() {
  const value = Number($('sensitivity').value);
  detector.threshold = 0.55 - value * 0.004;
  $('sensitivity-label').textContent = value >= 70 ? 'Alta' : value >= 35 ? 'Média' : 'Baixa';
}
async function devices() {
  try {
    const previous = $('device').value;
    const all = await navigator.mediaDevices.enumerateDevices();
    $('device').replaceChildren(new Option('Padrão do sistema', ''));
    for (const device of all.filter(d => d.kind === 'videoinput' && d.deviceId && d.deviceId !== 'default')) {
      $('device').add(new Option(device.label || `Câmera ${$('device').length}`, device.deviceId));
    }
    if ([...$('device').options].some(o => o.value === previous)) $('device').value = previous;
  } catch { /* Device labels become available after permission. */ }
}
function resetCalibration({ captureNeutral = false } = {}) {
  expression = new FacialExpression({ calibrate: captureNeutral });
  detector = new EpisodeCounter(); sensitivity();
  $('hint').textContent = captureNeutral ? 'Ajuste opcional: mantenha o rosto neutro por 1 segundo.' : 'Câmera pronta. Pode conversar e rir.';
}
async function stop(message) {
  generation++;
  if (state === 'running') elapsed += performance.now() - startedAt;
  clearTimeout(frameId);
  stream?.getTracks().forEach(track => track.stop()); stream = undefined;
  $('camera').srcObject = null;
  vision?.close(); vision = undefined;
  $('camera-placeholder').hidden = false;
  $('calibrate').disabled = true;
  document.body.classList.remove('laughing');
  $('meter-fill').style.width = '0%'; $('score').textContent = '—';
  $('signal-label').textContent = 'Câmera desligada';
  $('hint').textContent = message || 'Contagem pausada. O placar está salvo neste navegador.';
  setState('idle');
}
function observe(token, timestamp) {
  if (state !== 'running' || token !== generation) return;
  const video = $('camera');
  try {
    if (video.readyState >= 2 && video.currentTime !== lastVideo && timestamp - lastFrame >= 80) {
      lastFrame = timestamp; lastVideo = video.currentTime;
      const face = vision.detectForVideo(video, timestamp);
      const faces = face.faceLandmarks.length;
      const visible = faces === 1 && face.faceBlendshapes?.length === 1;
      if (!visible) {
        detector.update(0, timestamp / 1000, false);
        expression.observe([], timestamp / 1000, false);
        $('status').textContent = faces > 1 ? 'Vários rostos' : 'Sem rosto';
        $('signal-label').textContent = 'Aguardando um rosto';
        $('hint').textContent = faces > 1 ? 'Deixe apenas uma pessoa no enquadramento para atribuir a contagem.' : 'Posicione o rosto de frente para a câmera, com boa iluminação.';
        $('meter-fill').style.width = '0%'; $('score').textContent = '—';
        document.body.classList.remove('laughing');
      } else {
        const evidence = expression.observe(face.faceBlendshapes[0].categories, timestamp / 1000);
        if (!evidence.ready) {
          $('status').textContent = 'Ajustando rosto';
          $('signal-label').textContent = 'Calibrando — contagem suspensa';
          $('meter-fill').style.width = '0%'; $('score').textContent = '—';
          $('hint').textContent = evidence.phase === 'ready' ? 'Ajuste concluído. Pode conversar e rir.' : 'Mantenha o rosto neutro por 1 segundo…';
        } else {
          const score = evidence.score;
          const result = detector.update(score, timestamp / 1000);
          $('meter-fill').style.width = Math.round(score * 100) + '%';
          $('score').textContent = Math.round(score * 100) + ' / 100';
          $('signal-label').textContent = result.active ? 'Expressão de riso detectada!' : evidence.reason === 'speech' ? 'Movimento de fala ignorado' : evidence.score > 0 ? 'Sorriso em confirmação' : 'Rosto neutro';
          $('status').textContent = result.active ? 'Hahaha!' : 'Observando';
          document.body.classList.toggle('laughing', result.active);
          $('hint').textContent = result.active ? result.repeated ? 'Mais 4 segundos rindo: +1 no placar!' : 'Se continuar rindo, soma +1 a cada 4 segundos seguidos.' : 'Conversar normalmente não deve somar. Falar sorrindo pode contar.';
          if (result.counted) {
            count++; $('count').textContent = count;
            let person = participants.find(p => p.name === currentName);
            if (!person) { person = { name: currentName, count: 0 }; participants.push(person); }
            person.count++; renderRanking(); persist(); room.counted();
            window.coringaDesktop?.reportState({ running: true, count });
          }
        }
      }
    }
    frameId = setTimeout(() => observe(token, performance.now()), 80);
  } catch (error) { stop('Falha na análise facial. Tente iniciar novamente. ' + error.message); }
}
async function start() {
  if (state === 'running') return stop();
  if (state === 'loading') return;
  if (!applyName()) return;
  setState('loading');
  const token = ++generation;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Abra no Chrome ou Edge em http://localhost:3000 para usar a câmera.');
    const health = await fetch('/api/health', { signal: AbortSignal.timeout(5000) });
    if (!health.ok) throw new Error('O modelo facial não está pronto. Execute npm run setup no terminal.');
    const selected = $('device').value;
    const acquired = await navigator.mediaDevices.getUserMedia({ audio: false, video: { deviceId: selected ? { exact: selected } : undefined, width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } });
    if (token !== generation) { acquired.getTracks().forEach(t => t.stop()); return; }
    stream = acquired;
    $('camera').srcObject = stream;
    await $('camera').play();
    $('camera-placeholder').hidden = true;
    const loaded = await createVision();
    if (token !== generation) { loaded.close(); return; }
    vision = loaded;
    stream.getVideoTracks()[0].addEventListener('ended', () => { if (token === generation) stop('A câmera foi desconectada. Selecione outra e tente novamente.'); });
    lastFrame = lastVideo = -1;
    resetCalibration(); startedAt = performance.now(); setState('running');
    $('calibrate').disabled = false;
    frameId = setTimeout(() => observe(token, performance.now()), 80);
    await devices();
  } catch (error) {
    const messages = { NotAllowedError: 'Permita a câmera no navegador e tente novamente.', NotFoundError: 'Nenhuma câmera encontrada. Conecte uma e tente novamente.', NotReadableError: 'Não foi possível acessar a câmera. Confira se outro app a bloqueou.', OverconstrainedError: 'Essa câmera não está disponível. Selecione a padrão do sistema.' };
    if (token === generation) await stop(messages[error.name] || error.message);
  }
}
const room = setupRoom({
  getName: () => currentName,
  prepareName: applyName,
  isRunning: () => state === 'running',
  getCamera: () => state === 'running' && $('share-camera').checked ? $('camera') : null,
});
window.coringaDesktop?.onCommand(command => { if (command === 'pause') stop(); });
if (window.coringaDesktop) {
  const showUpdate = value => { if (value?.message) $('update-status').textContent = value.message; };
  window.coringaDesktop.onUpdate(showUpdate);
  window.coringaDesktop.updateStatus().then(showUpdate).catch(() => {});
  $('quit-app').hidden = false;
  $('quit-app').addEventListener('click', () => window.coringaDesktop.quit());
  $('background-note').textContent = 'A contagem continua na bandeja. Use Pausar ou Sair do Coringa para parar.';
} else {
  $('background-note').textContent = 'Para contar com a janela fechada, use o Coringa para Windows. No navegador, mantenha esta aba aberta; o navegador pode limitar a análise em segundo plano.';
}
$('calibrate').addEventListener('click', () => resetCalibration({ captureNeutral: true }));
$('start').addEventListener('click', start);
$('save-name').addEventListener('click', applyName);
$('name').addEventListener('change', applyName);
$('name').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); applyName(); } });
$('sensitivity').addEventListener('input', sensitivity);
$('share-camera').addEventListener('change', () => room.stateChanged());
$('reset').addEventListener('click', () => { $('reset-confirm').hidden = false; });
$('cancel-reset').addEventListener('click', () => { $('reset-confirm').hidden = true; });
$('confirm-reset').addEventListener('click', () => {
  if (state !== 'idle') return;
  participants = []; count = 0; elapsed = 0;
  $('count').textContent = '0'; $('timer').textContent = '00:00 de sessão';
  $('reset-confirm').hidden = true;
  persist(); renderRanking(); setState('idle');
});
$('export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ app: 'Coringa', exportedAt: new Date().toISOString(), participants: [...participants].sort((a, b) => b.count - a.count) }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = 'coringa-placar.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
setInterval(() => {
  const seconds = Math.floor((elapsed + (state === 'running' ? performance.now() - startedAt : 0)) / 1000);
  $('timer').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')} de sessão`;
}, 500);
window.addEventListener('pagehide', () => stop());
navigator.mediaDevices?.addEventListener('devicechange', devices);
sensitivity(); renderRanking(); devices();
setupClips();
const viewLinks = [...document.querySelectorAll('.topbar nav a')];
function showView() {
  const page = viewLinks.find(link => link.hash === location.hash) ?? viewLinks[0];
  for (const link of viewLinks) {
    $(link.hash.slice(1)).hidden = link !== page;
    if (link === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  window.dispatchEvent(new CustomEvent('coringa-view', { detail: page.hash }));
}
window.addEventListener('hashchange', showView);
showView();
