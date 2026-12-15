/** Minimal immutable complex arithmetic for the reflection model. */
export interface Cx {
  re: number;
  im: number;
}

export const cx = (re: number, im = 0): Cx => ({ re, im });
export const add = (a: Cx, b: Cx): Cx => ({ re: a.re + b.re, im: a.im + b.im });
export const sub = (a: Cx, b: Cx): Cx => ({ re: a.re - b.re, im: a.im - b.im });
export const mul = (a: Cx, b: Cx): Cx => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});
export const scale = (a: Cx, s: number): Cx => ({ re: a.re * s, im: a.im * s });
export const div = (a: Cx, b: Cx): Cx => {
  const den = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / den, im: (a.im * b.re - a.re * b.im) / den };
};
export const abs = (a: Cx): number => Math.hypot(a.re, a.im);
/** Principal square root (branch cut on the negative real axis, matching numpy). */
export const sqrt = (a: Cx): Cx => {
  const r = abs(a);
  const re = Math.sqrt((r + a.re) / 2);
  const im = Math.sqrt(Math.max(0, (r - a.re) / 2));
  return { re, im: a.im < 0 ? -im : im };
};
/** e^(jθ) */
export const expj = (theta: number): Cx => ({ re: Math.cos(theta), im: Math.sin(theta) });
