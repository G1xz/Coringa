class ScreenAudioTap extends AudioWorkletProcessor {
  block = new Float32Array(960);
  offset = 0;

  process(inputs) {
    const quantum = inputs.find(channels => channels.length)?.[0].length;
    if (!quantum) return true;
    for (let index = 0; index < quantum; index++) {
      let sample = 0;
      for (const channels of inputs) {
        if (!channels.length) continue;
        sample += channels.length > 1 ? (channels[0][index] + channels[1][index]) * .5 : channels[0][index];
      }
      this.block[this.offset++] = Math.max(-1, Math.min(1, sample / inputs.length));
      if (this.offset === this.block.length) {
        this.port.postMessage(this.block, [this.block.buffer]);
        this.block = new Float32Array(960);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('coringa-screen-audio', ScreenAudioTap);
