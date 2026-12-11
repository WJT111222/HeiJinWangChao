/** Mix six-digit sRGB hex colors with a ratio from 0 to 1. */
export function mixHexColor(from: string, to: string, ratio: number): string {
  const channels = [1, 3, 5].map(offset => {
    const start = parseInt(from.slice(offset, offset + 2), 16);
    const end = parseInt(to.slice(offset, offset + 2), 16);
    const value = Math.round(start + (end - start) * ratio);
    return value.toString(16).padStart(2, '0');
  });
  return '#' + channels.join('');
}
