/**
 * aHash(average hash)— 8x8グレースケールの平均輝度比較による64bit知覚ハッシュ。
 * AG-00の重複・転載検知(§11.3 phash列)のブラウザ側v0実装。
 * サーバー側sharpによる高精度pHashへの置換時も列は互換(16桁hex)。
 */

/** RGBA画素(8x8=64px, 256要素)から輝度配列を得る */
export function rgbaToLuma(rgba: Uint8ClampedArray): number[] {
  if (rgba.length !== 8 * 8 * 4) {
    throw new Error(`expected 8x8 RGBA (256 bytes), got ${rgba.length}`);
  }
  const luma: number[] = [];
  for (let i = 0; i < rgba.length; i += 4) {
    luma.push(0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0));
  }
  return luma;
}

/** 輝度64要素 → 平均以上=1 のビット列 → 16桁hex */
export function ahashFromLuma(luma: number[]): string {
  if (luma.length !== 64) throw new Error(`expected 64 luma values, got ${luma.length}`);
  const avg = luma.reduce((a, b) => a + b, 0) / 64;
  let hash = 0n;
  for (let i = 0; i < 64; i++) {
    hash = (hash << 1n) | ((luma[i] ?? 0) >= avg ? 1n : 0n);
  }
  return hash.toString(16).padStart(16, '0');
}

/** ハミング距離(重複判定のしきい値判断用、テスト・サーバー照合で共用) */
export function hammingDistance(hexA: string, hexB: string): number {
  let x = BigInt(`0x${hexA}`) ^ BigInt(`0x${hexB}`);
  let count = 0;
  while (x > 0n) {
    count += Number(x & 1n);
    x >>= 1n;
  }
  return count;
}
