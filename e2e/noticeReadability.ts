/** 在公告滚动区内按半屏步长阅读。返回尚未完整看见的行号，便于定位中段裁切。 */
export function readClosing(message: HTMLElement | SVGElement) {
  const content = message.parentElement!;
  const box = content.getBoundingClientRect();
  const footer = content.closest('dialog')?.querySelector('.notice-footer');
  const top = Math.max(0, box.top + content.clientTop);
  const bottom = Math.min(innerHeight, box.bottom - content.clientTop,
    footer?.getBoundingClientRect().top ?? innerHeight);
  const height = bottom - top;
  if (height <= 0) throw Error('公告没有可用阅读区域');

  const range = document.createRange();
  range.selectNodeContents(message);
  const lines = () => [...range.getClientRects()].filter(rect => rect.width && rect.height);
  const readable = (rect: DOMRect) => {
    if (rect.top < top || rect.bottom > bottom || rect.left < Math.max(0, box.left)
      || rect.right > Math.min(innerWidth, box.right)) return false;
    // 几何相交无法排除盖在文字上的其他控件。
    const samples = Math.ceil(rect.width / 8);
    for (let i = 0; i < samples; i++) {
      const x = rect.left + (i + 0.5) * rect.width / samples;
      if (!message.contains(document.elementFromPoint(x, rect.top + rect.height / 2))) return false;
    }
    return true;
  };

  const initial = lines();
  if (!initial.length) throw Error('公告结语没有可读行');
  const endVisible = readable(initial[initial.length - 1]);
  const missing = new Set(initial.map((_, i) => i + 1));
  const paragraph = message.getBoundingClientRect();
  const fits = paragraph.height <= height;
  const start = content.scrollTop + paragraph.top - top;
  const step = Math.max(1, Math.floor(height / 2));
  for (let offset = 0; offset < paragraph.height; offset += step) {
    const shift = fits ? (paragraph.height - height) / 2 : offset;
    content.scrollTo({ top: start + shift, behavior: 'instant' });
    lines().forEach((rect, i) => { if (readable(rect)) missing.delete(i + 1); });
    if (fits || !missing.size) break;
  }
  return { fits, endVisible, missing: [...missing] };
}
