import { describe, expect, it } from 'vitest';
import { ahashFromLuma, hammingDistance, rgbaToLuma } from './ahash';

const flat = (v: number) => Array(64).fill(v);

describe('ahashFromLuma', () => {
  it('左右で輝度が分かれる画像は前半1/後半0のビットになる', () => {
    const luma = [...Array(32).fill(200), ...Array(32).fill(10)];
    expect(ahashFromLuma(luma)).toBe('ffffffff00000000');
  });

  it('16桁hexを返す(先頭ゼロ埋め)', () => {
    const luma = [...Array(63).fill(10), 200]; // 最下位ビットのみ1
    const h = ahashFromLuma(luma);
    expect(h).toHaveLength(16);
    expect(h).toBe('0000000000000001');
  });

  it('軽微な輝度変化ではハッシュが大きく変わらない', () => {
    const base = Array.from({ length: 64 }, (_, i) => (i % 2 === 0 ? 180 : 40));
    const jittered = base.map((v) => v + 5);
    expect(hammingDistance(ahashFromLuma(base), ahashFromLuma(jittered))).toBeLessThanOrEqual(4);
  });

  it('反転画像とは遠いハッシュになる', () => {
    const base = [...Array(32).fill(200), ...Array(32).fill(10)];
    const inverted = [...Array(32).fill(10), ...Array(32).fill(200)];
    expect(hammingDistance(ahashFromLuma(base), ahashFromLuma(inverted))).toBe(64);
  });

  it('64要素以外は拒否する', () => {
    expect(() => ahashFromLuma(flat(1).slice(1))).toThrow();
  });
});

describe('rgbaToLuma', () => {
  it('白画素は輝度~255・黒画素は0', () => {
    const rgba = new Uint8ClampedArray(256);
    // 先頭画素を白に
    rgba[0] = 255;
    rgba[1] = 255;
    rgba[2] = 255;
    rgba[3] = 255;
    const luma = rgbaToLuma(rgba);
    expect(luma[0]).toBeCloseTo(255, 0);
    expect(luma[1]).toBe(0);
    expect(luma).toHaveLength(64);
  });
});
