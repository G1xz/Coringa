export const AUDIO_RATE = 48_000;
export const AUDIO_BLOCK = 960;

export async function captureAudio(stream, onSamples, { microphone = false, isActive = () => true } = {}) {
  const systemTrack = stream.getAudioTracks()[0];
  let mic, micUnavailable = false, context, tap;
  const sources = [];
  function stop() {
    if (tap) {
      tap.port.onmessage = null;
      tap.port.close();
    }
    for (const source of sources) source.disconnect();
    mic?.getTracks().forEach(track => track.stop());
    context?.close().catch(() => {});
  }
  try {
    if (microphone && isActive()) {
      try {
        mic = await navigator.mediaDevices.getUserMedia({
          video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch { micUnavailable = true; }
    }
    if (!isActive()) { stop(); return null; }
    const micTrack = mic?.getAudioTracks()[0];
    const tracks = [systemTrack, micTrack].filter(Boolean);
    if (!tracks.length) { stop(); return { micUnavailable: microphone }; }
    context = new AudioContext({ sampleRate: AUDIO_RATE });
    await context.audioWorklet.addModule('/audio-tap.js');
    if (!isActive()) { stop(); return null; }
    tap = new AudioWorkletNode(context, 'coringa-screen-audio', { numberOfInputs: tracks.length, numberOfOutputs: 0 });
    tap.port.onmessage = event => { if (isActive()) onSamples(event.data); };
    for (const [index, track] of tracks.entries()) {
      const source = context.createMediaStreamSource(new MediaStream([track]));
      sources.push(source);
      source.connect(tap, 0, index);
    }
    await context.resume();
    if (!isActive()) { stop(); return null; }
    return { stop, system: !!systemTrack, microphone: !!micTrack, micUnavailable: micUnavailable || microphone && !micTrack };
  } catch (error) {
    stop();
    throw error;
  }
}

export function audioDescription(audio, wantsSystem) {
  const active = [audio?.system && 'som do Windows', audio?.microphone && 'microfone'].filter(Boolean);
  const unavailable = [wantsSystem && !audio?.system && 'Som do Windows indisponível.',
    audio?.micUnavailable && 'Microfone indisponível. Confira o dispositivo e a permissão no Windows.'].filter(Boolean);
  return [active.length ? 'Áudio ativo: ' + active.join(' + ') + '.' : '', ...unavailable].filter(Boolean).join(' ');
}

export function packAudio(samples) {
  const pcm = new DataView(new ArrayBuffer(AUDIO_BLOCK * 2));
  for (let index = 0; index < AUDIO_BLOCK; index++) {
    pcm.setInt16(index * 2, Math.round(Math.max(-1, Math.min(1, samples[index])) * 32767), true);
  }
  return btoa(String.fromCharCode(...new Uint8Array(pcm.buffer)));
}

export function screenAudioPlayer() {
  let context;
  const streams = new Map();
  function enable() {
    try {
      context ??= new AudioContext();
      context.resume().catch(() => {});
    } catch {}
  }
  function clear(id) {
    for (const [key, stream] of streams) {
      if (id !== undefined && id !== key) continue;
      for (const source of stream.scheduled) source.stop();
      streams.delete(key);
    }
  }
  function play(id, encoded) {
    if (context?.state !== 'running' || typeof encoded !== 'string' || encoded.length !== 2560) return;
    const input = atob(encoded);
    if (input.length !== AUDIO_BLOCK * 2) return;
    let stream = streams.get(id);
    if (!stream) {
      stream = { scheduled: new Set(), next: context.currentTime + .075 };
      streams.set(id, stream);
    }
    if (stream.next > context.currentTime + .24) return;
    if (stream.next < context.currentTime) stream.next = context.currentTime + .04;
    const buffer = context.createBuffer(1, AUDIO_BLOCK, AUDIO_RATE);
    const output = buffer.getChannelData(0);
    for (let index = 0; index < output.length; index++) {
      const sample = input.charCodeAt(index * 2) | input.charCodeAt(index * 2 + 1) << 8;
      output[index] = (sample > 32767 ? sample - 65536 : sample) / 32768;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    stream.scheduled.add(source);
    source.onended = () => stream.scheduled.delete(source);
    source.start(stream.next);
    stream.next += AUDIO_BLOCK / AUDIO_RATE;
  }
  return { enable, play, clear };
}
