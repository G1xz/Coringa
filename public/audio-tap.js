class ScreenAudioTap extends AudioWorkletProcessor {
  block = new Float32Array(960);
  offset = 0;

  process(inputs) {
    const channels = inputs[0];
    if (!channels.length) return true;
    for (let index = 0; index < channels[0].length; index++) {
      this.block[this.offset++] = channels.length > 1 ? (channels[0][index] + channels[1][index]) * .5 : channels[0][index];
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
