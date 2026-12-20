import { useEffect, useRef, useState } from 'react';
import { openAssistantApi, saveAssistantApi, type AssistantApi } from '../../assistant/api';
import { cleanText } from '../../assistant/privacy';
import { ChannelSchema, defaultAiConfig, newChannel, readAiConfig } from '../../services/ai/configuration';
import { browserCredentials, CredentialVault } from '../../services/ai/credentials';
import { safeAiError } from '../../services/ai/errors';
import { AiConfigConflict, AiSaveFailure } from '../../services/ai/settingsWriteLock';
import { resolveModelRoute } from '../../services/ai/snapshot';
import { Dialog } from '../Dialog';
import { AiConnections, testChannel, useAiSettingsDraft } from '../settings/AiConnections';
import { protocolNames } from '../settings/aiPresets';
import { storedDraft } from '../settings/aiDraftMerge';
import { Icon } from './Icon';
import './assistant-api.css';

function gameRoute() {
  try { return resolveModelRoute(readAiConfig(localStorage), 'assistant'); }
  catch { return undefined; }
}

function GameChannel({ timeoutSeconds }: { timeoutSeconds: number }) {
  const [route] = useState(gameRoute);
  const [status, setStatus] = useState('');
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);
  if (!route) return <section className="api-current">
    <h3>尚未分配游戏模型</h3>
    <p>可在游戏设置的「渠道与密钥」添加渠道，也可以直接为浮生配置专属渠道。</p>
  </section>;
  async function test() {
    const controller = new AbortController();
    active.current = controller;
    setStatus('正在测试…');
    try {
      const latest = gameRoute();
      if (!latest || JSON.stringify(latest) !== JSON.stringify(route)) {
        setStatus('模型分配已变化，请重新打开 API 设置。');
        return;
      }
      await testChannel(latest.channel, latest.model, new CredentialVault(sessionStorage, localStorage), controller.signal, timeoutSeconds, true);
      setStatus('测试回复成功');
    } catch (error) {
      setStatus(controller.signal.aborted ? '已取消测试' : '测试失败 · ' + safeAiError(error).message);
    } finally { active.current = undefined; }
  }
  const secrets = browserCredentials();
  return <section className="api-current">
    <div className="api-provider">{cleanText(route.channel.name, secrets)} · {protocolNames[route.channel.protocol]}</div>
    <h3>{cleanText(route.model, secrets)}</h3>
    <p>使用游戏设置中「模型分配」的智能助手选项，默认跟随正文。切回此模式会保留已保存的专属渠道。</p>
    <button type="button" onClick={() => active.current ? active.current.abort() : void test()}>
      {active.current ? '取消测试' : '测试回复（可能产生少量费用）'}
    </button>
    {status && <p role="status">{status}</p>}
  </section>;
}

function ApiEditor({ start, timeoutSeconds, onClose }: {
  start: ReturnType<typeof openAssistantApi>; timeoutSeconds: number; onClose: () => void;
}) {
  const [mode, setMode] = useState<AssistantApi['mode']>(start.profile.mode);
  const [clear, setClear] = useState(false);
  const [notice, setNotice] = useState('');
  const workspace = useAiSettingsDraft(() => {
    // Only the editor needs a full draft. The stored profile contains one channel and no game routes.
    const config = defaultAiConfig();
    const channel = start.profile.channel ?? { ...newChannel(), name: '浮生专属', baseUrl: '' };
    config.channels = [channel];
    const draft = storedDraft(config, start.credentials);
    if (!start.profile.channel) draft.presets[channel.id] = '';
    return { draft, credentials: start.credentials, vault: start.vault, notice: '' };
  });
  const { draft, saving, setSaving } = workspace;
  const channel = draft.config.channels[0];
  const dedicated = mode === 'dedicated';
  const editor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const body = editor.current?.parentElement;
    if (!body) return;
    // The sheet shrinks when the keyboard appears. Keep the focused field above the save bar.
    const observer = new ResizeObserver(() => {
      const field = editor.current?.querySelector('input:focus,textarea:focus');
      if (field) field.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  async function save() {
    setNotice('');
    if (dedicated && (!channel.defaultModel || !ChannelSchema.safeParse(channel).success)) {
      setNotice('请检查渠道名称、服务地址、模型 ID 和生成参数。');
      return;
    }
    setSaving(true);
    try {
      await saveAssistantApi(start, dedicated
        ? { mode: 'dedicated', channel, key: draft.keys[channel.id], remember: draft.remember[channel.id] }
        : { mode: 'game', clear });
      onClose();
    } catch (error) {
      setNotice(error instanceof AiConfigConflict ? '其他页面已修改浮生配置。请关闭后重新打开 API 设置。'
        : error instanceof AiSaveFailure ? error.message : '未能保存，请检查本机存储空间与权限。');
    } finally { setSaving(false); }
  }
  function choose(next: AssistantApi['mode'], remove = false) {
    setMode(next);
    setClear(remove);
    setNotice('');
  }
  return <div className="api-workspace" ref={editor} inert={saving || undefined}>
    <div className="api-modes" role="group" aria-label="浮生渠道来源">
      <button type="button" aria-pressed={!dedicated} aria-label="使用游戏已有 API 渠道" onClick={() => choose('game', clear)}>
        <Icon name="link" />游戏已有渠道
      </button>
      <button type="button" aria-pressed={dedicated} aria-label="使用浮生专属 API 渠道" onClick={() => choose('dedicated')}>
        <Icon name="star" />浮生专属渠道
      </button>
    </div>
    {dedicated ? <AiConnections page="dedicated" workspace={workspace} timeoutSeconds={timeoutSeconds}
      onClear={() => choose('game', true)} /> : <GameChannel timeoutSeconds={timeoutSeconds} />}
    <footer>
      {notice ? <span role="alert">{notice}</span> : clear
        ? <span role="status">保存后清除专属渠道和本机密钥。<button onClick={() => choose('dedicated')}>撤销</button></span>
        : <span>仅影响浮生的下一次对话请求。配置保存在本机，不随存档导出。</span>}
      <button type="button" className="primary" onClick={save}>{saving ? '正在保存…' : '保存并使用'}</button>
    </footer>
  </div>;
}

export function AssistantApiSettings({ timeoutSeconds, onClose }: { timeoutSeconds: number; onClose: () => void }) {
  const [start] = useState(() => {
    try { return openAssistantApi(); } catch { return undefined; }
  });
  return <Dialog title="浮生 API 设置" seal="浮" eyebrow="智能助手 · 模型连接" onClose={onClose}
    className="assistant-api" closeLabel="关闭 API 设置" mobileVariant="sheet" sheetFull fitVisualViewport>
    {start ? <ApiEditor start={start} timeoutSeconds={timeoutSeconds} onClose={onClose} />
      : <p role="alert">浮生配置或浏览器存储无法读取。原配置已保留，请检查存储权限。</p>}
  </Dialog>;
}
