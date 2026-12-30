import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type LoadProgress = (fraction: number) => void;

/** Clamp a byte-progress event to 0..1; unknown totals report 0. */
export function progressFraction(loaded: number, total: number): number {
  if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(1, Math.max(0, loaded / total));
}

/** Promise wrapper around GLTFLoader.load with optional byte progress. */
export function loadGltf(loader: GLTFLoader, url: string, onProgress?: LoadProgress): Promise<GLTF> {
  return new Promise<GLTF>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        onProgress?.(1);
        resolve(gltf);
      },
      (event) => {
        if (onProgress && event.total > 0) onProgress(progressFraction(event.loaded, event.total));
      },
      (error) => reject(error),
    );
  });
}
