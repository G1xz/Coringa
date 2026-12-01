import { createInvite, parseInvite } from '/invite.mjs';
import { audioDescription, captureAudio, packAudio, screenAudioPlayer } from '/audio.js';
const $ = id => document.getElementById(id);
export function setupRoom({ getName, prepareName, isRunning, getCamera }) {
  const bridge = window.coringaDesktop;
  let connected = false, busy = false, total = 0, syncing = false, videoBusy = false, wasSharing = false, roomGeneration = 0;
  let round = 0, memberId, canReset = false, resetting = false;
  let liveMedia = false, screenStream, choosingScreen = false, screenAudio = false, stopScreenAudio;
  const audioPlayer = screenAudioPlayer();
  let team = false, directory = false, administrator = false, currentChannel = '';
  let serverList = [], refreshing = false, directoryRevision = 0, canCreateServer = false;
  let members = [];
  const liveFrames = new Map();
  const screenCards = new Map();
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
  const context = canvas.getContext('2d');
  const screenVideo = document.createElement('video');
  screenVideo.muted = true;
  const screenCanvas = document.createElement('canvas');
  const screenContext = screenCanvas.getContext('2d');
  const cameraCards = new Map();
  const lock = () => {
    for (const id of ['room-server', 'room-code', 'create-room', 'join-room', 'host-room', 'online-room', 'join-invite']) $(id).disabled = connected || busy;
    $('room-invite').readOnly = connected || busy;
    $('copy-invite').disabled = !connected || team;
    $('team-login').hidden = !bridge || team || connected;
    $('team-login').querySelector('button').disabled = busy;
    $('team-directory').hidden = !team || !directory;
    $('team-directory').classList.toggle('single-room', !canCreateServer);
    $('team-create').hidden = !canCreateServer;
    $('team-server-list').hidden = !canCreateServer && connected;
    $('room-title').textContent = directory && !canCreateServer && serverList.length ?
      serverList[0].name : team ? 'Servidores' : 'Acessar a call';
    $('team-admin').hidden = !team || !administrator;
    $('team-logout').hidden = !team;
    $('team-logout').disabled = busy;
    $('guest-rooms').hidden = !bridge || team;
    $('team-server-form').querySelector('button').disabled = busy;
    for (const button of $('team-server-list').querySelectorAll('button')) {
      const selected = button.dataset.channel === currentChannel;
      button.disabled = busy;
      button.setAttribute('aria-current', selected ? 'true' : 'false');
      button.lastElementChild.textContent = selected ? 'No canal' : 'Entrar';
    }
    $('room-current').hidden = !connected;
    $('leave-room').disabled = busy;
    $('reset-room').hidden = !connected || !canReset;
    $('reset-room').disabled = resetting;
    if (!connected || !canReset) $('reset-room-confirm').hidden = true;
    $('share-screen').disabled = !connected || !liveMedia || choosingScreen;
    $('share-screen').textContent = screenStream ? 'Parar de compartilhar tela' : 'Compartilhar tela';
    $('screen-audio-options').hidden = !connected || !screenAudio;
    $('send-screen-audio').disabled = choosingScreen || !!screenStream;
    $('send-screen-mic').disabled = choosingScreen || !!screenStream;
  };
  function renderScoreboard(snapshot) {
    const nextRound = snapshot.round ?? 0;
    if (nextRound < round) return;
    const changed = nextRound > round;
    if (changed) total = snapshot.members.find(member => member.id === memberId)?.count ?? 0;
    round = nextRound;
    members = snapshot.members;
    if (liveMedia) renderLiveMedia();
    canReset = snapshot.canReset === true;
    lock();
    $('room-message').textContent = changed ? 'Placar zerado. As próximas risadas já valem para a nova rodada.' : '';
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
      $('room-channel-title').textContent = 'Lobby por convite';
      connected = true; total = result.count || 0; roomGeneration++; $('room-code').value = result.code;
      round = result.round ?? 0; memberId = result.id; canReset = result.canReset;
      liveMedia = result.liveMedia;
      screenAudio = result.screenAudio;
      if (liveMedia) bridge.openMedia();
      $('camera-message').textContent = liveMedia ? 'Câmeras e telas ao vivo' : 'Para compartilhar tela, o anfitrião precisa atualizar o Coringa.';
      $('room-invite').value = createInvite({ server: $('room-server').value, code: result.code });
      $('room-message').textContent = 'Lobby pronto. Clique em Copiar convite e mande para a turma.';
      await sync();
      updateCameras();
    } catch (error) { $('room-message').textContent = error.message.replace(/^Error invoking remote method [\s\S]*?Error: /, ''); }
    finally { busy = false; lock(); }
  }
  function teamState(active, cloud = false) {
    team = active;
    window.dispatchEvent(new CustomEvent('coringa-team', { detail: { active, cloud } }));
  }
  function renderServers(servers) {
    serverList = servers;
    directoryRevision++;
    const list = $('team-server-list');
    list.replaceChildren();
    for (const server of servers) {
      const row = document.createElement('li');
      const name = document.createElement('h3');
      name.textContent = server.name;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'team-channel';
      button.dataset.channel = server.code;
      const channel = document.createElement('span');
      channel.textContent = '# ' + server.channel;
      const action = document.createElement('span');
      button.append(channel, action);
      button.addEventListener('click', () => joinChannel(server));
      row.append(name, button);
      list.append(row);
    }
    lock();
  }
  async function refreshServers() {
    if (!directory || refreshing) return;
    refreshing = true;
    const revision = directoryRevision;
    try {
      const { servers, canCreate = true } = await bridge.teamServers();
      if (!directory || directoryRevision !== revision) return;
      canCreateServer = canCreate;
      if (!serverList.length) $('team-directory-status').textContent = '';
      if (JSON.stringify(servers) !== JSON.stringify(serverList)) renderServers(servers);
      else lock();
    } catch {
      if (directory && directoryRevision === revision && !serverList.length) $('team-directory-status').textContent = 'Não foi possível carregar a lista. Tentando novamente…';
    } finally { refreshing = false; }
  }
  function enterChannel(result, title) {
    roomGeneration++;
    if (connected) clearLiveMedia();
    connected = true;
    total = result.count;
    round = result.round;
    memberId = result.id;
    canReset = result.canReset;
    liveMedia = result.liveMedia;
    screenAudio = result.screenAudio;
    $('room-channel-title').textContent = title;
    $('room-ranking').replaceChildren();
    $('camera-message').textContent = 'Câmeras e telas ao vivo';
    if (liveMedia) bridge.openMedia();
  }
  async function joinChannel(server) {
    if (busy || currentChannel === server.code) return;
    busy = true; lock();
    if ($('hear-screen-audio').checked) audioPlayer.enable();
    $('team-directory-status').textContent = 'Entrando no canal…';
    try {
      const result = await bridge.teamJoin(server.code);
      currentChannel = server.code;
      enterChannel(result, (canCreateServer ? server.name + ' / ' : '') + '# ' + server.channel);
      $('team-directory-status').textContent = '';
      await sync();
    } catch (error) { $('team-directory-status').textContent = error.message.replace(/^Error invoking remote method [\s\S]*?Error: /, ''); }
    finally { busy = false; lock(); }
  }
  $('team-server-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !directory || !canCreateServer) return;
    const form = event.currentTarget;
    busy = true; lock();
    try {
      const server = await bridge.teamServers({ name: $('new-server-name').value, channel: $('new-channel-name').value });
      renderServers([...serverList.filter(existing => existing.code !== server.code), server]);
      form.reset();
      $('team-create').open = false;
      $('team-directory-status').textContent = 'Servidor criado. Selecione o canal para entrar.';
    } catch (error) { $('team-directory-status').textContent = error.message.replace(/^Error invoking remote method [\s\S]*?Error: /, ''); }
    finally { busy = false; lock(); }
  });
  async function enterTeam(result) {
    $('name').value = result.name;
    prepareName();
    $('room-invite').value = ''; $('room-code').value = '';
    $('guest-rooms').open = false;
    $('room-message').textContent = result.sessionWarning ?? '';
    directory = result.directory;
    administrator = result.admin ?? result.canReset;
    teamState(true, result.cloudClips);
    if (directory) await refreshServers();
    else {
      enterChannel(result, 'Equipe / # Geral');
      await sync();
    }
  }
  $('team-login').addEventListener('submit', async event => {
    event.preventDefault();
    if (!bridge || team || connected || busy) return;
    busy = true; lock();
    try {
      const result = await bridge.teamConnect({ server: $('team-server').value, user: $('team-user').value.trim().toLowerCase(), password: $('team-password').value });
      await enterTeam(result);
    } catch (error) { $('room-message').textContent = error.message.replace(/^Error invoking remote method [\s\S]*?Error: /, ''); }
    finally { $('team-password').value = ''; busy = false; lock(); }
  });
  async function restoreTeam() {
    if (!bridge || busy || team || connected) return;
    busy = true; lock();
    try {
      const result = await bridge.teamResume();
      if (result) await enterTeam(result);
    } catch (error) {
      $('room-message').textContent = error.message.replace(/^Error invoking remote method [\s\S]*?Error: /, '');
      if (error.message.includes('Sem conexão para recuperar')) setTimeout(restoreTeam, 15000);
    } finally { busy = false; lock(); }
  }
  $('team-provision').addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button');
    button.disabled = true;
    try {
      await bridge.teamAccount({ user: $('new-team-user').value.trim().toLowerCase(), name: $('new-team-name').value, password: $('new-team-password').value });
      $('team-provision').reset();
      $('team-provision-status').textContent = 'Conta criada. Passe o usuário e a senha para essa pessoa em particular.';
    } catch (error) { $('team-provision-status').textContent = error.message.replace(/^Error invoking remote method [\s\S]*?Error: /, ''); }
    finally { button.disabled = false; }
  });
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
      connected = false; busy = false; roomGeneration++; clearLiveMedia(); lock();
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
    if (busy) return;
    busy = true;
    clearChannel();
    if (!directory) teamState(false);
    lock();
    try { await bridge.roomLeave(); }
    finally { busy = false; lock(); }
    $('room-message').textContent = 'Você saiu do canal.';
  });
  $('team-logout').addEventListener('click', async () => {
    if (busy || !team) return;
    busy = true;
    directory = false;
    canCreateServer = false;
    administrator = false;
    clearChannel();
    teamState(false);
    $('team-admin').open = false;
    $('team-create').open = false;
    $('team-provision').reset();
    $('team-server-form').reset();
    $('team-provision-status').textContent = '';
    $('team-directory-status').textContent = '';
    renderServers([]);
    try { await bridge.teamLogout(); }
    finally { busy = false; lock(); }
    $('room-message').textContent = '';
    $('team-user').focus();
  });
  function clearChannel() {
    connected = false;
    currentChannel = '';
    roomGeneration++;
    clearLiveMedia();
    cameraCards.clear();
    $('camera-grid').replaceChildren();
    $('camera-empty').hidden = false;
    $('camera-message').textContent = 'Entre em um canal para ver as câmeras dos participantes.';
  }
  if (bridge) $('room-browser-note').hidden = true;
  else for (const id of ['room-server', 'room-code', 'create-room', 'join-room', 'host-room', 'online-room', 'join-invite', 'copy-invite']) $(id).disabled = true;
  setInterval(sync, 2500);
  setInterval(() => { if (!busy) refreshServers(); }, 8000);
  lock();
  restoreTeam();
  window.addEventListener('online', restoreTeam);
  $('hear-screen-audio').addEventListener('change', event => {
    if (event.target.checked) audioPlayer.enable();
    else audioPlayer.clear();
  });
  $('servidores').addEventListener('pointerdown', () => {
    if ($('hear-screen-audio').checked) audioPlayer.enable();
  });
  function clearLiveMedia() {
    stopScreen();
    audioPlayer.clear();
    liveFrames.clear();
    members = [];
    renderLiveMedia();
    liveMedia = false;
  }
  function stopScreen() {
    if (!screenStream) return;
    $('screen-audio-status').textContent = '';
    stopScreenAudio?.();
    stopScreenAudio = undefined;
    for (const track of screenStream.getTracks()) track.stop();
    screenStream = undefined;
    screenVideo.srcObject = null;
    bridge.screenState(false);
    bridge.sendMedia('screen', null).catch(() => {});
    liveFrames.delete(memberId + ':screen');
    renderLiveMedia();
    lock();
  }
  $('share-screen').addEventListener('click', async () => {
    if (screenStream) { stopScreen(); return; }
    if (!connected || !liveMedia || choosingScreen) return;
    const generation = roomGeneration;
    choosingScreen = true;
    lock();
    try {
      const withAudio = screenAudio && $('send-screen-audio').checked;
      const withMicrophone = screenAudio && $('send-screen-mic').checked;
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 12 }, audio: withAudio ? { restrictOwnAudio: true } : false,
      });
      if (!connected || generation !== roomGeneration) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      screenStream = stream;
      screenVideo.srcObject = stream;
      stream.getVideoTracks()[0].addEventListener('ended', stopScreen, { once: true });
      await screenVideo.play();
      if ((withAudio || withMicrophone) && screenStream === stream) {
        try {
          let pending = false;
          const audio = await captureAudio(stream, samples => {
            if (pending || screenStream !== stream) return;
            pending = true;
            bridge.sendMedia('screen-audio', packAudio(samples)).catch(() => {}).finally(() => { pending = false; });
          }, { microphone: withMicrophone, isActive: () => screenStream === stream });
          if (screenStream !== stream) audio?.stop?.();
          else {
            stopScreenAudio = audio?.stop;
            $('screen-audio-status').textContent = audioDescription(audio, withAudio);
          }
        } catch {
          if (screenStream === stream) $('screen-audio-status').textContent = 'A tela está ao vivo. O áudio não pôde ser iniciado.';
        }
      }
      if (screenStream === stream) bridge.screenState(true);
    } catch (error) {
      stopScreen();
      if (error.name !== 'NotAllowedError' && error.name !== 'AbortError') $('camera-message').textContent = 'Não foi possível abrir a tela selecionada.';
    } finally {
      choosingScreen = false;
      lock();
    }
  });
  bridge?.onCommand(command => { if (command === 'stop-screen') stopScreen(); });
  function renderLiveMedia() {
    const visible = members.map(member => ({ ...member, image: liveFrames.get(member.id + ':camera')?.image }))
      .filter(member => member.image);
    renderCameras(visible);
    const present = new Set();
    for (const member of members) {
      const frame = liveFrames.get(member.id + ':screen');
      if (!frame) continue;
      present.add(member.id);
      let card = screenCards.get(member.id);
      if (!card) {
        const root = document.createElement('figure');
        const image = document.createElement('img');
        image.alt = 'Tela compartilhada';
        const title = document.createElement('figcaption');
        root.append(image, title);
        $('screen-grid').append(root);
        card = { root, image, title };
        screenCards.set(member.id, card);
      }
      card.title.textContent = 'Tela de ' + member.name;
      if (card.image.src !== frame.image) card.image.src = frame.image;
    }
    for (const [id, card] of screenCards) {
      if (!present.has(id)) { card.root.remove(); screenCards.delete(id); }
    }
    $('screen-grid').hidden = present.size === 0;
    $('camera-empty').hidden = visible.length > 0 || present.size > 0;
  }
  function receiveFrame({ id, kind, image }) {
    if (kind === 'screen' && image === null) audioPlayer.clear(id);
    const key = id + ':' + kind;
    if (image === null) liveFrames.delete(key);
    else liveFrames.set(key, { image, at: performance.now() });
    renderLiveMedia();
  }
  bridge?.onMediaFrame(data => {
    if (!connected || !liveMedia) return;
    try {
      const frame = JSON.parse(data);
      if (frame.kind === 'screen-audio' && /^[a-f0-9]{24}$/.test(frame.id) && $('hear-screen-audio').checked) {
        audioPlayer.play(frame.id, frame.samples);
        return;
      }
      if (/^[a-f0-9]{24}$/.test(frame.id) && ['camera', 'screen'].includes(frame.kind) &&
          (frame.image === null || typeof frame.image === 'string' && frame.image.startsWith('data:image/jpeg;base64,'))) receiveFrame(frame);
    } catch {}
  });
  bridge?.onMediaClosed(() => {
    if (!connected || !liveMedia) return;
    liveFrames.clear();
    audioPlayer.clear();
    renderLiveMedia();
    $('camera-message').textContent = 'Reconectando câmeras e telas…';
    setTimeout(() => { if (connected && liveMedia) bridge.openMedia(); }, 1500);
  });
  setInterval(() => {
    let expired = false;
    for (const [key, frame] of liveFrames) {
      if (performance.now() - frame.at > 5000) { liveFrames.delete(key); expired = true; }
    }
    if (expired) renderLiveMedia();
  }, 1000);
  function sendFrames(kind, source, surface, drawing, interval, limit) {
    let pending = false, lastTime, lastSent = -Infinity;
    setInterval(async () => {
      if (!connected || !liveMedia || pending) { lastTime = undefined; return; }
      const video = source();
      const key = memberId + ':' + kind;
      const generation = roomGeneration;
      pending = true;
      try {
        if (!video || video.readyState < 2) {
          lastTime = undefined;
          if (liveFrames.has(key)) {
            receiveFrame({ id: memberId, kind, image: null });
            await bridge.sendMedia(kind, null);
          }
          return;
        }
        if (video.currentTime === lastTime && performance.now() - lastSent < 1000) return;
        lastTime = video.currentTime;
        lastSent = performance.now();
        if (kind === 'screen') {
          const scale = Math.min(1, 960 / video.videoWidth, 720 / video.videoHeight);
          const width = Math.max(16, Math.round(video.videoWidth * scale));
          const height = Math.max(16, Math.round(video.videoHeight * scale));
          if (surface.width !== width || surface.height !== height) { surface.width = width; surface.height = height; }
        }
        drawing.drawImage(video, 0, 0, surface.width, surface.height);
        let image = surface.toDataURL('image/jpeg', kind === 'screen' ? .65 : .45);
        if (image.length > limit) image = surface.toDataURL('image/jpeg', .25);
        if (image.length <= limit && await bridge.sendMedia(kind, image) && generation === roomGeneration && source() === video) {
          receiveFrame({ id: memberId, kind, image });
          $('camera-message').textContent = 'Câmeras e telas ao vivo';
        }
      } catch {} finally { pending = false; }
    }, interval);
  }
  sendFrames('camera', getCamera, canvas, context, 100, 44_000);
  sendFrames('screen', () => screenStream && screenVideo, screenCanvas, screenContext, 200, 131_095);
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
    if (!connected || videoBusy || liveMedia) return;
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
        $('camera-message').textContent = 'Prévias ao vivo · para compartilhar tela, o anfitrião precisa atualizar o Coringa.';
      }
    } catch { if (connected) { renderCameras([]); $('camera-message').textContent = 'Tentando reconectar as câmeras…'; } }
    finally { videoBusy = false; }
  }
  setInterval(updateCameras, 500);
  return { locked: () => connected || busy, counted() { if (connected) { total++; sync(); } }, stateChanged() { sync(); updateCameras(); } };
}
