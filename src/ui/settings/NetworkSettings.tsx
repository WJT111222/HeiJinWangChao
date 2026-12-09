import { useState } from 'react';
import { relayMode, setRelayMode } from '../../services/ai/corsRelay';
export function NetworkSettings({ openTiming }: { openTiming: () => void }) {
  const [mode, setMode] = useState(relayMode), [error, setError] = useState('');
  return <>
    <section className="ai-card" aria-label="网页版跨域中转"><h4>网页版跨域中转</h4>
      <label className="toggle"><input type="checkbox" checked={mode === 'auto'} onChange={event => {
        const next = event.target.checked ? 'auto' : 'off';
        try { setRelayMode(next); setMode(next); setError(''); } catch { setError('未能保存中转偏好，请检查本地存储权限。'); }
      }}/>允许本站跨域中转</label>
      <p>模型列表在符合条件时可以自动回退中转。生成和测试回复默认直连，发送前可到「渠道与密钥」为渠道选用本站中转。能获取模型列表也可能无法直连生成。直连没有取得可读响应时，服务商可能已受理或计费，请核对用量后再主动重试。</p>
      <p>断点续写使用本次确认的路线。小猫之神普通生成、手机私聊、小剧场、生图提示词等沿用单次直连。</p>
      {error && <p role="alert">{error}</p>}</section>
    <h4>安全说明</h4><p className="ai-sec">直连时密钥只发往你填写的服务；启用中转时，本站服务器也会处理密钥和请求内容。服务方和同一网站的脚本可能接触到密钥。浏览器存储不是安全的密钥库，在公共电脑上请关闭「记住密钥」。密钥不会进入游戏存档、提示词或诊断详情。请求开始时会冻结渠道、模型、参数和密钥，更改配置不影响正在执行的请求。</p>
    <h4>和自动重试的关系</h4><p>直连明确返回的失败仍按「失败自动重试」处理。直连交付不确定或本站中转失败时，等待玩家操作。详见 <button className="ai-link" onClick={openTiming} aria-label="前往超时与重试">超时与重试</button>。</p>
  </>;
}
