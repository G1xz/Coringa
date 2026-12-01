export const AUDIO_RATE = 48_000;
export const AUDIO_BLOCK = 960;

export async function captureAudio(stream, onSamples) {
  const track = stream.getAudioTracks()[0];
  if (!track) return null;
  const context = new AudioContext({ sampleRate: AUDIO_RATE });
  try {
    await context.audioWorklet.addModule('/audio-tap.js');
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const tap = new AudioWorkletNode(context, 'coringa-screen-audio', { numberOfOutputs: 0 });
    tap.port.onmessage = event => onSamples(event.data);
    source.connect(tap);
    await context.resume();
    return () => {
      tap.port.onmessage = null;
      tap.port.close();
      source.disconnect();
      context.close().catch(() => {});
    };
  } catch (error) {
    context.close().catch(() => {});
    throw error;
  }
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
