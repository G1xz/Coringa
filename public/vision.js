import { FaceLandmarker, FilesetResolver } from '/vendor/vision_bundle.mjs';
export async function createVision() {
  const files = await FilesetResolver.forVisionTasks('/vendor/wasm');
  return FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: '/models/face_landmarker.task', delegate: 'CPU' },
    runningMode: 'VIDEO', numFaces: 2, outputFaceBlendshapes: true,
    minFaceDetectionConfidence: .5, minFacePresenceConfidence: .5, minTrackingConfidence: .5,
  });
}
