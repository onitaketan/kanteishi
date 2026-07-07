'use client';

import { ahashFromLuma, rgbaToLuma } from './ahash';

/**
 * AG-00 Intake/Quality のブラウザ側一次処理(§9.1 / FR-01):
 * canvas再エンコードで EXIF(位置情報等)を除去しつつ長辺1600pxへ圧縮し、
 * sha256(完全一致・重複検知)と aHash(類似検知)を計算する。
 * 原本は端末外に出る前にこの関数を必ず通すこと(§11.1 プライバシー)。
 */

export interface PreparedImage {
  blob: Blob; // EXIF除去+圧縮済みJPEG
  sha256: string;
  phash: string;
  width: number;
  height: number;
}

const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.85;

async function decodeOriented(file: File): Promise<ImageBitmap> {
  // 'from-image': EXIF orientationを画素に焼き込んでから捨てる(回転ズレ防止)
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return await createImageBitmap(file);
  }
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', JPEG_QUALITY);
  });
}

export async function prepareImage(file: File): Promise<PreparedImage> {
  const bitmap = await decodeOriented(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');
  ctx.drawImage(bitmap, 0, 0, width, height);

  // aHash: 8x8に縮小した画素から計算
  const hashCanvas = document.createElement('canvas');
  hashCanvas.width = 8;
  hashCanvas.height = 8;
  const hashCtx = hashCanvas.getContext('2d', { willReadFrequently: true });
  if (!hashCtx) throw new Error('canvas 2d context unavailable');
  hashCtx.drawImage(bitmap, 0, 0, 8, 8);
  const phash = ahashFromLuma(rgbaToLuma(hashCtx.getImageData(0, 0, 8, 8).data));
  bitmap.close();

  const blob = await toBlob(canvas);
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');

  return { blob, sha256, phash, width, height };
}
