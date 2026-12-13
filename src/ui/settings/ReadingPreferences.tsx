import type { Settings } from './model';
import './reading-preferences.css';

type Display = Settings['display'];
export function readingStyle(display: Display) {
  return {
    'data-reading-size': display.readingSize === 'normal' ? undefined : display.readingSize,
    'data-reading-spacing': display.readingSpacing === 'normal' ? undefined : display.readingSpacing,
    'data-reading-margin': display.readingMargin === 'normal' ? undefined : display.readingMargin,
  };
}

const groups = [
  ['readingSize', '正文字号', [['small', '小'], ['normal', '默认'], ['large', '大'], ['larger', '特大']]],
  ['readingSpacing', '正文行距', [['compact', '紧凑'], ['normal', '默认'], ['loose', '宽松']]],
  ['readingMargin', '左右留白', [['narrow', '窄'], ['normal', '默认'], ['wide', '宽']]],
] as const;

export function ReadingPreferences({ display, choose }: {
  display: Display;
  choose: <K extends keyof Display>(key: K, value: Display[K]) => void;
}) {
  return <section className="reading-preferences" aria-label="手机阅读排版" {...readingStyle(display)}>
    <h3 className="settings-subheading">手机阅读排版</h3>
    <p className="reading-sample">雨声渐远，末班车驶过江面。隔着一层薄雾，山城的灯火一盏接一盏亮了起来。</p>
    {groups.map(([key, title, options]) => <div key={key} className="reading-choices" role="group" aria-label={title}>
      <strong>{title}</strong>
      {options.map(([value, label]) => <button type="button" key={value}
        aria-pressed={(display[key] ?? 'normal') === value}
        onClick={() => choose(key, value)}>{label}</button>)}
    </div>)}
    <p className="muted">点选即保存，普通模式和沉浸阅读都生效。</p>
  </section>;
}
