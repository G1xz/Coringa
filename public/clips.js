import { BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedVideoPacketSource, Output, WebMOutputFormat } from '/vendor/mediabunny.mjs';
import { AUDIO_RATE, audioDescription, captureAudio } from '/audio.js';

const $ = id => document.getElementById(id);
const BUFFER_LIMIT = 48 * 1024 * 1024;
const clipStatus = message => { $('clip-status').textContent = message; };
const cleanError = error => error.message.replace(/^Error invoking remote method [\s\S]*?Error: /, '');

export function setupClips() {
  const desktop = window.coringaDesktop;
  if (!desktop) return;
  const video = $('clip-preview');
  const player = $('clip-player');
  let stream, encoder, timer, starting = false, saving = false, cloud = false, teamActive = false;
  let audioEncoder, stopAudio, audioConfig, audioPackets = [], windowSeconds = 30;
  let packets = [], bytes = 0, pendingClip, cursor, libraryGeneration = 0, accountGeneration = 0;
  let playbackGeneration = 0, playingSource, playbackUrl;
  const dateLabel = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  function ui() {
    $('clip-start').disabled = starting;
    $('clip-start').textContent = stream ? 'Parar captura privada' : 'Iniciar captura privada';
    for (const id of ['clip-size', 'clip-fps', 'clip-duration', 'clip-audio', 'clip-mic']) $(id).disabled = starting || !!stream;
    const ready = !starting && (!!pendingClip || packets.length >= 2);
    $('clip-save').disabled = !cloud || !ready || saving;
    $('clip-local').disabled = !ready || saving;
    $('clip-destination').textContent = cloud ? 'Google Drive conectado. Seus envios aparecem em Meus clipes.' :
      teamActive ? 'O Drive está indisponível para esta sessão. Você pode salvar no PC.' :
        'Para salvar no Google Drive, entre com sua conta na Call.';
  }
  function stop() {
    clearInterval(timer);
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    stopAudio?.();
    stopAudio = undefined;
    if (audioEncoder?.state !== 'closed') audioEncoder?.close();
    audioEncoder = undefined;
    audioPackets = [];
    audioConfig = undefined;
    $('clip-audio-status').textContent = '';
    if (encoder?.state !== 'closed') encoder?.close();
    encoder = undefined;
    video.srcObject = null; video.hidden = true;
    packets = []; bytes = 0;
    desktop.clipState(false);
    ui();
  }
  function add(chunk, metadata) {
    const packet = EncodedPacket.fromEncodedChunk(chunk);
    packets.push({ packet, metadata });
    bytes += packet.data.length;
    let remove = 0;
    while (remove < packets.length - 1 && (packet.timestamp - packets[remove].packet.timestamp > windowSeconds || bytes > BUFFER_LIMIT)) {
      bytes -= packets[remove++].packet.data.length;
    }
    if (remove) {
      while (remove < packets.length && packets[remove].packet.type !== 'key') bytes -= packets[remove++].packet.data.length;
      packets.splice(0, remove);
      while (audioPackets.length && audioPackets[0].timestamp < (packets[0]?.packet.timestamp ?? packet.timestamp)) audioPackets.shift();
    }
    // A new key frame supplies its own decoder configuration.
    if (packets.length === 1 || packets.length === 2) ui();
  }
  async function startAudio(captured, base, microphone) {
    if (!globalThis.AudioEncoder) return null;
    const config = { codec: 'opus', sampleRate: AUDIO_RATE, numberOfChannels: 1, bitrate: 96_000 };
    if (!(await AudioEncoder.isConfigSupported(config)).supported || stream !== captured) return null;
    let timestamp;
    const codec = new AudioEncoder({
      output(chunk, metadata) {
        audioConfig = metadata?.decoderConfig ?? audioConfig;
        audioPackets.push(EncodedPacket.fromEncodedChunk(chunk));
        while (audioPackets.length && audioPackets.at(-1).timestamp - audioPackets[0].timestamp > windowSeconds + 1) audioPackets.shift();
      },
      error() { $('clip-audio-status').textContent = 'O áudio foi interrompido durante a captura.'; },
    });
    codec.configure(config);
    audioEncoder = codec;
    const audio = await captureAudio(captured, samples => {
      if (stream !== captured || codec.state !== 'configured') return;
      const duration = samples.length * 1_000_000 / AUDIO_RATE;
      timestamp ??= Math.max(0, (performance.now() - base) * 1000 - duration);
      const start = Math.round(timestamp);
      timestamp += duration;
      if (codec.encodeQueueSize > 10) return;
      const data = new AudioData({ format: 'f32-planar', sampleRate: AUDIO_RATE, numberOfFrames: samples.length,
        numberOfChannels: 1, timestamp: start, data: samples });
      try { codec.encode(data); } finally { data.close(); }
    }, { microphone, isActive: () => stream === captured });
    if (stream !== captured) { audio?.stop?.(); return null; }
    stopAudio = audio?.stop;
    return audio;
  }
  async function start() {
    if (stream) { stop(); clipStatus('Captura privada encerrada.'); return; }
    if (starting) return;
    starting = true; ui();
    try {
      if (!globalThis.VideoEncoder) throw new Error('Este computador não oferece o codificador de vídeo necessário.');
      const fps = Number($('clip-fps').value);
      const heightLimit = Number($('clip-size').value);
      windowSeconds = Number($('clip-duration').value);
      if (!Number.isInteger(windowSeconds) || windowSeconds < 5 || windowSeconds > 180) throw new Error('Escolha uma duração de 5 a 180 segundos.');
      const withAudio = $('clip-audio').checked;
      const withMicrophone = $('clip-mic').checked;
      $('clip-audio-status').textContent = '';
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: fps, max: fps } }, audio: withAudio ? { restrictOwnAudio: true } : false,
      });
      const track = stream.getVideoTracks()[0];
      track.addEventListener('ended', () => { stop(); clipStatus('A janela de captura foi fechada.'); }, { once: true });
      video.srcObject = stream; video.hidden = false;
      await video.play();
      if (!stream) return;
      const scale = Math.min(1, heightLimit / video.videoHeight, (heightLimit * 16 / 9) / video.videoWidth);
      const width = Math.max(2, Math.floor(video.videoWidth * scale / 2) * 2);
      const height = Math.max(2, Math.floor(video.videoHeight * scale / 2) * 2);
      const config = { codec: 'vp8', width, height, framerate: fps,
        bitrate: Math.round(Math.min(5_000_000 * (height / 1080) * (fps / 30), BUFFER_LIMIT * 8 * .85 / windowSeconds - 96_000)),
        latencyMode: 'realtime', hardwareAcceleration: 'no-preference' };
      if (!(await VideoEncoder.isConfigSupported(config)).supported) throw new Error('Esta combinação de resolução e FPS não é suportada neste PC.');
      if (!stream) return;
      const surface = new OffscreenCanvas(width, height);
      const drawing = surface.getContext('2d');
      let decoderConfig;
      encoder = new VideoEncoder({
        output(chunk, metadata) {
          decoderConfig = metadata?.decoderConfig || decoderConfig;
          add(chunk, chunk.type === 'key' && decoderConfig ? { decoderConfig } : undefined);
        },
        error(error) { stop(); clipStatus('A captura parou. Tente reduzir a resolução. ' + error.message); },
      });
      encoder.configure(config);
      let lastVideoTime = -1, lastKey = -Infinity, lastEncoded = -Infinity;
      const base = performance.now();
      timer = setInterval(() => {
        if (!encoder || encoder.encodeQueueSize > 3 || video.readyState < 2 || video.currentTime === lastVideoTime) return;
        const timestamp = Math.round((performance.now() - base) * 1000);
        if (timestamp - lastEncoded < 1_000_000 / fps - 1500) return;
        lastVideoTime = video.currentTime; lastEncoded = timestamp;
        const keyFrame = timestamp - lastKey >= 1_000_000;
        if (keyFrame) lastKey = timestamp;
        try {
          drawing.drawImage(video, 0, 0, width, height);
          const frame = new VideoFrame(surface, { timestamp, duration: Math.round(1_000_000 / fps) });
          try { encoder.encode(frame, { keyFrame }); } finally { frame.close(); }
        } catch { stop(); clipStatus('A janela selecionada parou de fornecer imagens.'); }
      }, Math.floor(500 / fps));
      desktop.clipState(true);
      clipStatus(`Captura privada ativa · até ${windowSeconds}s · ${width}×${height} · alvo de ${fps} FPS`);
      if (withAudio || withMicrophone) {
        const captured = stream;
        const audio = await startAudio(captured, base, withMicrophone).catch(() => null);
        if (stream === captured) $('clip-audio-status').textContent = audio ?
          audioDescription(audio, withAudio) : 'O áudio não pôde ser iniciado. A captura de vídeo continua.';
      }
    } catch (error) {
      stop();
      clipStatus(error.name === 'NotAllowedError' || error.name === 'AbortError' ? 'Seleção cancelada.' : cleanError(error));
    } finally { starting = false; ui(); }
  }
  async function save(destination) {
    if (saving || destination === 'drive' && !cloud) return;
    const generation = accountGeneration;
    saving = true; ui();
    try {
      if (!pendingClip) {
        const snapshot = packets.slice();
        if (snapshot.length < 2 || snapshot[0].packet.type !== 'key') throw new Error('Aguarde a captura dos primeiros quadros.');
        const target = new BufferTarget();
        const output = new Output({ format: new WebMOutputFormat(), target });
        const source = new EncodedVideoPacketSource('vp8');
        output.addVideoTrack(source);
        const first = snapshot[0].packet.timestamp;
        const last = snapshot.at(-1).packet;
        const sounds = audioConfig ? audioPackets.filter(packet => packet.timestamp >= first &&
          packet.timestamp + packet.duration <= last.timestamp + last.duration) : [];
        const sound = sounds.length ? new EncodedAudioPacketSource('opus') : null;
        const soundConfig = audioConfig;
        if (sound) output.addAudioTrack(sound);
        await output.start();
        let nextSound = 0;
        for (const { packet, metadata } of snapshot) {
          while (nextSound < sounds.length && sounds[nextSound].timestamp < packet.timestamp) {
            const audio = sounds[nextSound++];
            await sound.add(audio.clone({ timestamp: audio.timestamp - first }), nextSound === 1 ? { decoderConfig: soundConfig } : undefined);
          }
          await source.add(packet.clone({ timestamp: packet.timestamp - first }), metadata);
        }
        while (nextSound < sounds.length) {
          const audio = sounds[nextSound++];
          await sound.add(audio.clone({ timestamp: audio.timestamp - first }), nextSound === 1 ? { decoderConfig: soundConfig } : undefined);
        }
        await output.finalize();
        if (generation !== accountGeneration) return;
        pendingClip = target.buffer;
      }
      if (destination === 'drive') clipStatus('Enviando clipe privado ao Google Drive…');
      const result = await desktop.clipSave(pendingClip, destination);
      if (generation !== accountGeneration) return;
      if (result) {
        pendingClip = undefined;
        if (result === 'drive') { clipStatus('Clipe salvo no Google Drive.'); refresh(); }
        else { clipStatus('Clipe salvo no PC. Ele já aparece em Meus clipes.'); refreshLocal(); }
      }
      else clipStatus('Salvamento cancelado. Você ainda pode salvar este clipe.');
    } catch (error) { if (generation === accountGeneration) clipStatus(cleanError(error)); }
    finally { saving = false; ui(); }
  }
  function clipTitle(name) {
    const stamp = /^coringa-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d\.\d{3}Z)/.exec(name);
    const date = stamp && new Date(stamp[1] + ':' + stamp[2] + ':' + stamp[3]);
    return date && Number.isFinite(date.valueOf()) ? dateLabel.format(date) : name;
  }
  function resetPlayer() {
    playbackGeneration++;
    playingSource = undefined;
    player.pause();
    player.removeAttribute('src');
    player.load();
    player.hidden = true;
    if (playbackUrl) URL.revokeObjectURL(playbackUrl);
    playbackUrl = undefined;
    $('clip-playback').hidden = true;
    $('clip-play-status').textContent = '';
  }
  async function playClip(name, source, load) {
    resetPlayer();
    const generation = playbackGeneration;
    playingSource = source;
    $('clip-playback').hidden = false;
    $('clip-play-title').textContent = clipTitle(name);
    $('clip-play-status').textContent = 'Carregando vídeo…';
    try {
      const result = await load();
      if (generation !== playbackGeneration) return;
      const blob = result instanceof Blob ? result : new Blob([result], { type: 'video/webm' });
      playbackUrl = URL.createObjectURL(blob);
      player.src = playbackUrl;
      player.hidden = false;
      $('clip-play-status').textContent = '';
      if (!$('clipes').hidden) player.play().catch(() => {});
    } catch (error) {
      if (generation === playbackGeneration) $('clip-play-status').textContent = cleanError(error);
    }
  }
  function clipRow(name, source, load) {
    const row = document.createElement('li');
    row.className = 'clip-row';
    const label = document.createElement('span');
    label.textContent = clipTitle(name);
    label.title = name;
    const play = document.createElement('button');
    play.className = 'icon-button';
    play.textContent = 'Assistir';
    play.addEventListener('click', () => playClip(name, source, load));
    row.append(label, play);
    return row;
  }
  async function refreshLocal() {
    try {
      const names = await desktop.clipLocalList();
      const rows = document.createDocumentFragment();
      for (const name of names) rows.append(clipRow(name, 'local', () => desktop.clipLocalPreview(name)));
      $('clip-local-list').replaceChildren(rows);
      $('clip-local-empty').textContent = names.length ? '' : 'Nenhum clipe na pasta Vídeos / Coringa.';
    } catch (error) { $('clip-local-empty').textContent = cleanError(error); }
  }
  async function refresh(next) {
    const generation = ++libraryGeneration;
    try {
      const result = await desktop.clipList(next);
      if (!cloud || generation !== libraryGeneration) return;
      $('clip-library-status').textContent = '';
      const list = $('clip-list');
      if (!next) list.replaceChildren();
      for (const clip of result.files) {
        const row = clipRow(clip.name, 'drive', () => desktop.clipPreview(clip.id));
        if (clip.selected) row.firstElementChild.textContent += ' · divulgação';
        const download = document.createElement('button');
        download.className = 'text-button'; download.textContent = 'Baixar';
        download.onclick = () => desktop.clipDownload(clip.id).catch(error => clipStatus(cleanError(error)));
        row.append(download);
        if (clip.mine && !clip.selected) {
          const select = document.createElement('button');
          select.className = 'text-button'; select.textContent = 'Enviar pra divulgação';
          select.onclick = async () => {
            select.disabled = true;
            try { await desktop.clipSelect(clip.id); await refresh(); }
            catch (error) { clipStatus(cleanError(error)); select.disabled = false; }
          };
          row.append(select);
        }
        list.append(row);
      }
      cursor = result.next;
      $('clip-next').hidden = !cursor;
      $('clip-drive-empty').textContent = list.childElementCount ? '' : 'Nenhum clipe no Drive.';
    } catch (error) { if (cloud && generation === libraryGeneration) $('clip-library-status').textContent = cleanError(error); }
  }
  $('clip-start').onclick = start;
  $('clip-save').onclick = () => save('drive');
  $('clip-local').onclick = () => save('local');
  $('clip-refresh').onclick = () => refresh();
  $('clip-next').onclick = () => { if (cursor) refresh(cursor); };
  $('clip-close').onclick = resetPlayer;
  $('clip-choose').disabled = false;
  $('clip-choose').onclick = () => $('clip-file').click();
  $('clip-file').onchange = event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) playClip(file.name, 'local', () => file);
  };
  player.addEventListener('error', () => {
    if (playbackUrl) $('clip-play-status').textContent = 'Não foi possível reproduzir este vídeo.';
  });
  desktop.onCommand(command => { if (command === 'stop-clip') { stop(); clipStatus('Captura privada encerrada.'); } });
  window.addEventListener('coringa-view', event => {
    if (event.detail === '#clipes') refreshLocal();
    else player.pause();
  });
  window.addEventListener('pagehide', () => { stop(); resetPlayer(); });
  window.addEventListener('coringa-team', event => {
    if (teamActive && !event.detail.active) {
      accountGeneration++;
      if (playingSource === 'drive') resetPlayer();
      pendingClip = undefined;
      stop();
      clipStatus('Você saiu da equipe. Inicie outra captura para clipar.');
    }
    teamActive = event.detail.active;
    cloud = event.detail.cloud;
    libraryGeneration++;
    $('clip-refresh').hidden = !cloud;
    $('clip-next').hidden = true;
    cursor = undefined;
    $('clip-drive-empty').textContent = cloud ? '' : 'Entre com sua conta na Call para ver os clipes do Drive.';
    $('clip-library-status').textContent = '';
    $('clip-list').replaceChildren();
    if (cloud) refresh();
    ui();
  });
  $('clip-drive-empty').textContent = 'Entre com sua conta na Call para ver os clipes do Drive.';
  clipStatus('Captura privada pronta. Selecione qualidade e a janela do jogo.');
  ui();
}
