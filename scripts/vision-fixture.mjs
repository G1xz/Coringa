export function visionFixture({ repeat = false, sustained = false, immediate = false } = {}) {
  return `export async function createVision() {
    let first;
    return { close() {}, detectForVideo(video, timestamp) {
      first ??= timestamp;
      const t = (timestamp - first) / 1000 + (${immediate} ? 2.3 : 0);
      const repeating = ${repeat};
      const multiple = !repeating && t > 3.7 && t < 4.1;
      const missing = !repeating && t > 4.1 && t < 4.5;
      const normalSpeech = t >= 1.1 && t < 2.3;
      const laughing = t >= 2.3 && (${sustained} || (repeating ? (t-2.3)%3 < 1.2 : t < 5.1 || t >= 6.4 && t < 7.7));
      const smile = t < 1.1 ? .02 : normalSpeech ? .44 : laughing ? .8 : .02;
      const values = { mouthSmileLeft: smile, mouthSmileRight: smile,
        eyeSquintLeft: laughing ? .25 : .02, eyeSquintRight: laughing ? .25 : .02,
        jawOpen: normalSpeech || laughing ? .3 + Math.sin(t*8)*.2 : .01 };
      const categories = Object.entries(values).map(([categoryName, score]) => ({ categoryName, score }));
      return { faceLandmarks: missing ? [] : multiple ? [[],[]] : [[]], faceBlendshapes: missing ? [] : multiple ? [{categories},{categories}] : [{categories}] };
    }};
  }`;
}
