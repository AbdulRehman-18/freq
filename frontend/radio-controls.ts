/** Device-independent rotary controls and frequency math. */
export const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
export const frequency = (value: number) => clamp(Math.round(value * 10) / 10, 88, 108);
export const dialRotation = (mhz: number) => (frequency(mhz) - 98.3) * 12;
export const wrapIndex = (index: number, count: number) => count > 0 ? ((index % count) + count) % count : 0;
// Angle clockwise from twelve o'clock. A dead zone prevents angle jumps in the centre.
export function polar(x: number, y: number, cx: number, cy: number, radius: number): number | undefined {
  const dx=x-cx, dy=y-cy;
  return Math.hypot(dx,dy) < radius*.14 ? undefined : Math.atan2(dx,-dy)*180/Math.PI;
}
export const turnDelta = (last: number, next: number) => ((next-last+540)%360)-180;
export function detents(remainder: number, angle: number, size: number) {
  const total=remainder+angle;
  const steps=Math.trunc(total/size);
  return { steps, remainder: total-steps*size };
}
