import { useState, useSyncExternalStore } from 'react';
import { installState, requestInstall, subscribeInstall } from './installPrompt';

function subscribeFullscreen(listener: () => void) {
  document.addEventListener('fullscreenchange', listener);
  document.addEventListener('fullscreenerror', listener);
  return () => {
    document.removeEventListener('fullscreenchange', listener);
    document.removeEventListener('fullscreenerror', listener);
  };
}

function fullscreenState() {
  const { fullscreenEnabled, fullscreenElement, exitFullscreen } = document;
  if (fullscreenElement && typeof exitFullscreen === 'function') return 'active';
  return fullscreenEnabled && typeof document.documentElement.requestFullscreen === 'function'
    && typeof exitFullscreen === 'function' ? 'available' : 'unsupported';
}

export function MobileReadingMenu({ enter, close }: { enter: () => void; close: () => void }) {
  const fullscreen = useSyncExternalStore(subscribeFullscreen, fullscreenState);
  const install = useSyncExternalStore(subscribeInstall, installState);
  const [guide, setGuide] = useState(false);
  const [error, setError] = useState('');
  const showInstall = install === 'available' || install === 'manual';
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  async function toggleFullscreen() {
    setError('');
    try {
      if (fullscreen === 'active') await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      close();
    } catch {
      setError(fullscreen === 'active' ? '请使用系统返回操作退出全屏。' : '浏览器未允许全屏，可使用沉浸阅读。');
    }
  }

  if (guide && showInstall) return <section className="install-guide" aria-label="添加到主屏幕">
    <h3>把黑金王朝添加到主屏幕</h3>
    <p>从主屏幕图标启动，可在支持的设备上用独立窗口阅读。</p>
    <h4>先备份，再切换窗口</h4>
    <p>新窗口可能使用独立存储，尤其是 iPhone。请先在首页车票上「导出备份」，手动收藏的历史节点需逐个导出。未发送的输入请另存。</p>
    <p>若新窗口里看不到原存档，请「导入备份」。渠道、密钥、设置、世界书和文学预设配置需另行准备。</p>
    {install === 'available'
      ? <button type="button" onClick={() => {
          setError('');
          void requestInstall().catch(() => setError('未能打开安装提示，请使用浏览器菜单。'));
        }}>安装黑金王朝</button>
      : <p>{apple
        ? '用 Safari 打开游戏，点「分享」→「添加到主屏幕」→「添加」。如有「作为网页 App 打开」，请开启。'
        : '打开浏览器菜单，选择「安装应用」或「添加到主屏幕」。若没有这些选项，可继续在网页中使用沉浸阅读。'}</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" onClick={() => setGuide(false)}>返回游戏菜单</button>
  </section>;

  return <>
    <button onClick={enter}><span className="mobile-seal" aria-hidden="true">阅</span>沉浸阅读</button>
    {fullscreen !== 'unsupported'
      ? <button onClick={() => void toggleFullscreen()}><span className="mobile-seal" aria-hidden="true">屏</span>
          {fullscreen === 'active' ? '退出全屏' : '全屏模式'}</button>
      : <p className="screen-hint">此浏览器不支持全屏，可开启沉浸阅读{showInstall ? '或添加到主屏幕' : ''}。</p>}
    {error && <p className="screen-hint" role="alert">{error}</p>}
    {showInstall && <button onClick={() => { setError(''); setGuide(true); }}>
      <span className="mobile-seal" aria-hidden="true">装</span>添加到主屏幕</button>}
  </>;
}
