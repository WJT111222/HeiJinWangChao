import { DiagnosticOptions } from './FaultNotice';
import { useEffect, useRef, useState } from 'react';
import { openAssistantApi, saveAssistantApi, type AssistantApi } from '../../assistant/api';
import { officialAssistant } from '../../assistant/character';
import { cleanText } from '../../assistant/privacy';
import { ChannelSchema, defaultAiConfig, newChannel, readAiConfig } from '../../services/ai/configuration';
import { browserCredentials, CredentialVault } from '../../services/ai/credentials';
import { safeAiError } from '../../services/ai/errors';
import { AiConfigConflict, AiSaveFailure } from '../../services/ai/settingsWriteLock';
import { resolveModelRoute } from '../../services/ai/snapshot';
import { Dialog } from '../Dialog';
import { useDesktopFeedback } from '../Feedback';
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
    <div className="api-kicker"><Icon name="model" />智能助手模型</div>
    <h3>尚未分配游戏模型</h3>
    <p>可在游戏设置的「渠道与密钥」添加渠道，也可以直接为助手配置专属渠道。</p>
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
    <div className="api-kicker"><Icon name="model" />智能助手模型</div>
    <h3>{cleanText(route.model, secrets)}</h3>
    <dl>
      <div><dt>游戏渠道</dt><dd>{cleanText(route.channel.name, secrets)}</dd></div>
      <div><dt>接口格式</dt><dd>{protocolNames[route.channel.protocol]}</dd></div>
    </dl>
    <p>在游戏设置的「模型分配」中更换智能助手模型，默认跟随正文。切回游戏渠道会保留已保存的专属配置。</p>
    <button type="button" onClick={() => active.current ? active.current.abort() : void test()}>
      <Icon name="link" />
      {active.current ? '取消测试' : '测试回复（可能产生少量费用）'}
    </button>
    {status && <p role="status">{status}</p>}
  </section>;
}

function ApiEditor({ start, label, timeoutSeconds, onClose }: {
  label: string; start: ReturnType<typeof openAssistantApi>; timeoutSeconds: number; onClose: () => void;
}) {
  const desktop = useDesktopFeedback();
  const [mode, setMode] = useState<AssistantApi['mode']>(start.profile.mode);
  const [clear, setClear] = useState(false);
  const [notice, setNotice] = useState('');
  const workspace = useAiSettingsDraft(() => {
    // Only the editor needs a full draft. The stored profile contains one channel and no game routes.
    const config = defaultAiConfig();
    const channel = start.profile.channel ?? { ...newChannel(), name: label + '专属', baseUrl: '' };
    config.channels = [channel];
    const draft = storedDraft(config, start.credentials);
    if (!start.profile.channel) draft.presets[channel.id] = '';
    return { draft, credentials: start.credentials, vault: start.vault, notice: '' };
  });
  const { draft, saving, setSaving } = workspace;
  const channel = draft.config.channels[0];
  const dedicated = mode === 'dedicated';
  const panel = useRef<HTMLDivElement>(null);
  const hasProvider = dedicated && Boolean(draft.presets[channel.id]);
  useEffect(() => {
    const body = panel.current;
    if (!body) return;
    // The sheet shrinks when the keyboard appears. Keep the focused field above the save bar.
    const observer = new ResizeObserver(() => {
      const field = body.querySelector('input:focus,textarea:focus');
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
      setNotice(error instanceof AiConfigConflict ? '其他页面已修改助手配置。请关闭后重新打开 API 设置。'
        : error instanceof AiSaveFailure ? error.message : '未能保存，请检查本机存储空间与权限。');
    } finally { setSaving(false); }
  }
  function choose(next: AssistantApi['mode'], remove = false) {
    if (next !== mode) panel.current?.scrollTo(0, 0);
    setMode(next);
    setClear(remove);
    setNotice('');
  }
  // Move keyboard focus with the viewport, without activating a test or opening the soft keyboard.
  function jump(selector: string) {
    const section = panel.current?.querySelector<HTMLElement>(selector);
    if (!section) return;
    if (section instanceof HTMLDetailsElement) section.open = true;
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start' });
  }
  const navigation = hasProvider && <nav aria-label="专属渠道表单导航">
    {desktop && <h3>快速定位</h3>}
    <button type="button" onClick={() => jump('.ai-ed-hd')}>服务商</button>
    {desktop && <button type="button" onClick={() => jump('.ai-grid2')}>连接与认证</button>}
    <button type="button" onClick={() => jump('.ai-connect')}>测试与输出</button>
    {desktop && <button type="button" onClick={() => jump('.ai-adv')}>高级设置</button>}
  </nav>;
  const modes = (
    <div className="api-modes" role="group" aria-label={label + '渠道来源'}>
      <button type="button" aria-pressed={!dedicated} aria-label="使用游戏已有 API 渠道" onClick={() => choose('game', clear)}>
        <Icon name="link" /><span>游戏已有渠道{desktop && <small>沿用游戏中的模型分配</small>}</span>
      </button>
      <button type="button" aria-pressed={dedicated} aria-label={'使用' + label + '专属 API 渠道'} onClick={() => choose('dedicated')}>
        <Icon name="star" /><span>{label}专属渠道{desktop && <small>独立设置服务商与模型</small>}</span>
      </button>
    </div>
  );
  return <div className="api-workspace" inert={saving || undefined}>
    {desktop ? <aside className="api-rail">
      <h3>渠道来源</h3>
      {modes}
      {navigation}
    </aside> : modes}
    <div className="api-panel" ref={panel}>
      {dedicated ? <AiConnections page="dedicated" modelLabel={label + '模型 ID'} workspace={workspace} timeoutSeconds={timeoutSeconds}
        onClear={() => choose('game', true)} /> : <GameChannel timeoutSeconds={timeoutSeconds} />}
      <DiagnosticOptions />
      {!desktop && hasProvider && <p className="api-local">专属配置由所有助手共用，保存在本机，不随存档导出。</p>}
    </div>
    <footer>
      {notice ? <span role="alert">{notice}</span> : clear
        ? <span role="status">保存后清除专属渠道和本机密钥。<button onClick={() => choose('dedicated')}>撤销</button></span>
        : !desktop && navigation ? navigation : <span>所有助手共用该配置。仅保存在本机，不随存档导出。</span>}
      <button type="button" className="primary" onClick={save}>{saving ? '正在保存…' : '保存并使用'}</button>
    </footer>
  </div>;
}

export function AssistantApiSettings({ custom, timeoutSeconds, onClose }: {
  custom?: boolean; timeoutSeconds: number; onClose: () => void;
}) {
  const label = custom ? '助手' : officialAssistant.name;
  const [start] = useState(() => {
    try { return openAssistantApi(); } catch { return undefined; }
  });
  return <Dialog title={label + ' API 设置'} seal={label[0]} eyebrow="官方与自定义助手共用" onClose={onClose}
    className="assistant-api" closeLabel="关闭 API 设置" mobileVariant="sheet" sheetFull fitVisualViewport>
    {start ? <ApiEditor start={start} label={label} timeoutSeconds={timeoutSeconds} onClose={onClose} />
      : <div className="api-panel"><p role="alert">助手配置或浏览器存储无法读取。原配置已保留，请检查存储权限。</p>
        <DiagnosticOptions /></div>}
  </Dialog>;
}
