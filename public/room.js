import { createInvite, parseInvite } from '/invite.mjs';
const $ = id => document.getElementById(id);
export function setupRoom({ getName, prepareName, isRunning, getCamera }) {
  const bridge = window.coringaDesktop;
  let connected = false, busy = false, total = 0, syncing = false, videoBusy = false, wasSharing = false, roomGeneration = 0;
  let round = 0, memberId, canReset = false, resetting = false;
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
  const context = canvas.getContext('2d');
  const cameraCards = new Map();
  const lock = () => {
    for (const id of ['room-server', 'room-code', 'create-room', 'join-room', 'host-room', 'online-room', 'join-invite']) $(id).disabled = connected || busy;
    $('room-invite').readOnly = connected || busy;
    $('copy-invite').disabled = !connected;
    $('leave-room').hidden = !connected;
    $('reset-room').hidden = !connected || !canReset;
    $('reset-room').disabled = resetting;
    if (!connected || !canReset) $('reset-room-confirm').hidden = true;
  };
  function renderScoreboard(snapshot) {
    const nextRound = snapshot.round ?? 0;
    if (nextRound < round) return;
    const changed = nextRound > round;
    if (changed) total = snapshot.members.find(member => member.id === memberId)?.count ?? 0;
    round = nextRound;
    canReset = snapshot.canReset === true;
    lock();
    $('room-message').textContent = changed ? 'Placar zerado. As próximas risadas já valem para a nova rodada.' : `Lobby conectado · ${snapshot.members.length} participante(s) · placar atualizado`;
    $('room-ranking').replaceChildren();
    snapshot.members.forEach((member, index) => {
      const row = document.createElement('li');
      const name = document.createElement('span'); name.className = 'participant';
      name.textContent = `${index + 1}. ${member.name} · ${member.online ? member.active ? 'contando' : 'pausado' : 'offline'}`;
      const count = document.createElement('strong'); count.textContent = member.count;
      row.append(name, count); $('room-ranking').append(row);
    });
  }
  async function sync() {
    if (!connected || syncing || resetting) return;
    syncing = true;
    const generation = roomGeneration;
    try {
      const snapshot = await bridge.roomSync(total, isRunning(), getName(), round);
      if (connected && generation === roomGeneration && snapshot && !resetting) renderScoreboard(snapshot);
    } catch { if (connected && generation === roomGeneration && !resetting) $('room-message').textContent = 'Sem conexão. A contagem continua local e será reenviada ao reconectar.'; }
    finally { syncing = false; }
  }
  $('reset-room').addEventListener('click', () => {
    $('reset-room-confirm').hidden = false;
    $('confirm-room-reset').focus();
  });
  $('cancel-room-reset').addEventListener('click', () => {
    $('reset-room-confirm').hidden = true;
    $('reset-room').focus();
  });
  $('confirm-room-reset').addEventListener('click', async () => {
    if (!connected || !canReset || resetting) return;
    const generation = roomGeneration;
    $('reset-room-confirm').hidden = true;
    resetting = true; lock();
    try {
      const snapshot = await bridge.roomReset(round);
      if (connected && generation === roomGeneration && snapshot) renderScoreboard(snapshot);
    } catch {
      if (connected && generation === roomGeneration) $('room-message').textContent = 'Não foi possível confirmar que o placar zerou. Confira o placar antes de tentar de novo.';
    } finally {
      resetting = false; lock();
    }
  });
  async function connect(create, online = false) {
    if (!bridge || busy || connected) return;
    if (!prepareName()) return;
    busy = true; lock();
    try {
      if (online) {
        $('room-message').textContent = 'Abrindo lobby online… pode levar alguns instantes. Mantenha o aplicativo aberto.';
        const hosted = await bridge.roomOnline();
        $('room-server').value = hosted.server;
      }
      const result = await bridge.roomConnect({ server: $('room-server').value.trim(), code: $('room-code').value.trim().toLowerCase(), name: getName(), create });
      connected = true; total = result.count || 0; roomGeneration++; $('room-code').value = result.code;
      round = result.round ?? 0; memberId = result.id; canReset = result.canReset;
      $('room-invite').value = createInvite({ server: $('room-server').value, code: result.code });
      $('room-message').textContent = 'Lobby pronto. Clique em Copiar convite e mande para a turma.';
      await sync();
      updateCameras();
    } catch (error) { $('room-message').textContent = error.message.replace(/^Error invoking remote method [\s\S]*?Error: /, ''); }
    finally { busy = false; lock(); }
  }
  $('create-room').addEventListener('click', () => connect(true));
  $('join-room').addEventListener('click', () => connect(false));
  $('online-room').addEventListener('click', () => connect(true, true));
  $('join-invite').addEventListener('click', () => {
    if (busy || connected) return;
    try {
      const invite = parseInvite($('room-invite').value);
      $('room-server').value = invite.server; $('room-code').value = invite.code;
      connect(false);
    } catch (error) { $('room-message').textContent = error.message; }
  });
  $('copy-invite').addEventListener('click', async () => {
    try { await bridge.copyInvite($('room-invite').value); $('copy-invite').textContent = 'Convite copiado ✓'; }
    catch { $('room-message').textContent = 'Não foi possível copiar. Selecione o convite e use Ctrl+C.'; }
    setTimeout(() => { $('copy-invite').textContent = 'Copiar convite'; }, 2000);
  });
  bridge?.onCommand(command => {
    if (command === 'lobby-disconnected') {
      connected = false; busy = false; roomGeneration++; lock();
      $('room-message').textContent = 'A conexão online do anfitrião encerrou. Crie outro lobby e envie um novo convite.';
    }
  });
  $('host-room').addEventListener('click', async () => {
    $('host-room').disabled = true;
    try {
      const hosted = await bridge.roomHost();
      $('room-server').value = hosted.server;
      $('room-message').textContent = 'Servidor iniciado neste computador. Crie uma sala. Amigos na mesma rede/VPN usam ' + (hosted.addresses.join(' ou ') || 'o IP deste computador na porta 3210') + ' e o código. Permita a porta 3210 no firewall se necessário.';
    } catch { $('room-message').textContent = 'Não foi possível hospedar na porta 3210. Verifique se já existe outro servidor em execução.'; }
    finally { $('host-room').disabled = connected || busy; }
  });
  $('leave-room').addEventListener('click', async () => {
    connected = false; busy = true; roomGeneration++; lock();
    await bridge.roomLeave(); busy = false; lock();
    cameraCards.clear(); $('camera-grid').replaceChildren(); $('camera-empty').hidden = false;
    $('room-message').textContent = 'Você saiu da sala. Seu placar local continua salvo.';
  });
  if (bridge) $('room-browser-note').hidden = true;
  else for (const id of ['room-server', 'room-code', 'create-room', 'join-room', 'host-room', 'online-room', 'join-invite', 'copy-invite']) $(id).disabled = true;
  setInterval(sync, 2500);
  function renderCameras(members) {
    const present = new Set();
    for (const member of members) {
      present.add(member.id);
      let card = cameraCards.get(member.id);
      if (!card) {
        const root = document.createElement('article'); root.className = 'camera-card'; root.dataset.memberId = member.id;
        const image = document.createElement('img'); image.alt = 'Câmera do participante';
        const placeholder = document.createElement('span'); placeholder.className = 'camera-off'; placeholder.textContent = 'Câmera não compartilhada';
        const name = document.createElement('strong');
        root.append(image, placeholder, name); $('camera-grid').append(root);
        card = { root, image, placeholder, name }; cameraCards.set(member.id, card);
      }
      card.name.textContent = member.name;
      const showing = typeof member.image === 'string' && member.image.startsWith('data:image/jpeg;base64,');
      card.image.hidden = !showing; card.placeholder.hidden = showing;
      if (showing) { if (card.image.src !== member.image) card.image.src = member.image; }
      else card.image.removeAttribute('src');
    }
    for (const [id, card] of cameraCards) if (!present.has(id)) { card.root.remove(); cameraCards.delete(id); }
    $('camera-empty').hidden = members.length > 0;
  }
  async function updateCameras() {
    if (!connected || videoBusy) return;
    videoBusy = true;
    const generation = roomGeneration;
    try {
      const video = getCamera();
      if (video && video.readyState >= 2) {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        let image = canvas.toDataURL('image/jpeg', .45);
        if (image.length > 44_000) image = canvas.toDataURL('image/jpeg', .2);
        if (image.length <= 44_000) { await bridge.roomCamera(image); wasSharing = true; }
      } else if (wasSharing) { await bridge.roomCamera(null); wasSharing = false; }
      const snapshot = await bridge.roomCameras();
      if (connected && generation === roomGeneration && snapshot) {
        renderCameras(snapshot.members);
        $('camera-message').textContent = 'Prévias ao vivo · sem áudio · imagens não são gravadas';
      }
    } catch { if (connected) { renderCameras([]); $('camera-message').textContent = 'Tentando reconectar as câmeras…'; } }
    finally { videoBusy = false; }
  }
  setInterval(updateCameras, 500);
  return { locked: () => connected || busy, counted() { if (connected) { total++; sync(); } }, stateChanged() { sync(); updateCameras(); } };
}
