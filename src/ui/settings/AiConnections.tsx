import { compatibleBase, credentialScope } from '../../services/ai/compatibleEndpoints';
import { classifyAiAddress, isDirectOnlyAiAddress } from '../../services/ai/address';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AiConfigSchema, captureAiConfigUndo, configIssue,
  defaultAiConfig, defaultMaxOutputTokens, modelIdSchema, modelIssue,
  newChannel,
  readAiConfigForEditing,
  saveAiConfig,
  setModelRouteFollow, removeChannel, routeDefaults, followTargets, isOpenAiCompatible,
} from '../../services/ai/configuration';
import { configRules } from '../../services/ai/configDiagnostic';
import type { SettingsPage } from './settingsPages';
import type { ModelRoute, Channel, Protocol } from '../../services/ai/configuration';
import { CredentialVault, credentialId } from '../../services/ai/credentials';
import { defaultVertex, vertexBaseUrl, vertexConfigValid, type VertexConfig } from '../../services/ai/vertex';
import { AiConfigConflict, AiSaveFailure, AiReloadRequired, LegacyReceiptConflict, readLatestAiSettings, effectiveRouteModel, mergeAiDraft, storedDraft, withAiSaveLock, type AiDraft as Draft } from './aiDraftMerge';
import type { VaultSnapshot } from '../../services/ai/credentials';
import { channelSnapshot, selectedModelRoute } from '../../services/ai/snapshot';
import { AiClient } from '../../services/ai/client';
import { clearGenerationRelayProbe, observeGenerationRelayAddress } from '../../services/ai/generationRelayProbe';
import { relayTarget } from '../../services/ai/relayTarget';
import { configError, safeAiError } from '../../services/ai/errors';
import { ThemedSelect } from '../components/ThemedSelect';
import { ModelCatalog } from './modelCatalog';
import { Feedback, useDesktopFeedback } from '../Feedback';
import type { FeedbackLevel } from '../Feedback';
import { Dialog } from '../Dialog';
import { OutputTokenLimit } from './OutputTokenLimit';
import { presetById, presets, protocolNames, validEndpoint } from './aiPresets';
import type { PresetId } from './aiPresets';
import { stages } from './modelStages';
import './ai-connections.css';

const routingGroups = [['主线回合', stages.slice(0, 4)], ['手机', stages.slice(4, 7)], ['记忆', stages.slice(7, 8)], ['扩展功能', stages.slice(8)]] as const;
const short: Record<ModelRoute, string> = { story: '正文', entities: '人物与实体', variables: '主角与现场', world: '场外与网络', memory: '记忆总结', phone:'私聊', phoneGroup: '群聊', blackbook:'小黑书', theater:'小剧场', imagePrompt:'生图提示词', diary:'伴侣日记', assistant:'智能助手' };
type Optional = Exclude<ModelRoute, 'story'>;
type TestState = { model: string; status: 'loading' | 'ok' | 'err'; text: string; detail?: string };

function credentialLabel(channel: Channel) {
  return channel.protocol === 'vertex' && channel.vertex?.auth !== 'apiKey' ? 'OAuth 访问令牌' : '密钥';
}

function testTokenLimit(channel: Channel) {
  // Vertex 的推理和最终回复共用输出预算。
  const limit = channel.protocol === 'vertex' ? 512 : 32;
  return Math.min(channel.parameters.maxOutputTokens ?? limit, limit);
}

export function testChannel(target: Channel, model: string, vault: CredentialVault, signal: AbortSignal, timeoutSeconds: number, assistant = false) {
  const probe = { ...target, defaultModel: model, parameters: { ...target.parameters, maxOutputTokens: testTokenLimit(target) } };
  return new AiClient().generate(channelSnapshot(probe, vault, model, assistant ? 'assistant' : 'story'),
    [{ role: 'user', content: '请仅回复 OK。' }], { signal, timeoutSeconds, ...(assistant && { recordInspection: false, automaticRelay: true }) });
}

function VertexAuth({ config, patch }: { config: VertexConfig; patch: (values: Partial<VertexConfig>) => void }) {
  return <>
    <div className="ai-lbl">认证方式 <em>由浏览器直连 Google Cloud</em></div>
    <div className="ai-chips" role="group" aria-label="认证方式">
      {([['oauth', '标准（OAuth）'], ['apiKey', 'Express（API 密钥）']] as const).map(([auth, label]) =>
        <button key={auth} type="button" className="ai-chip" aria-pressed={config.auth === auth}
          onClick={() => patch({ auth })}>{label}</button>)}
    </div>
    {config.auth === 'oauth' ? <div className="ai-grid2">
      <div>
        <div className="ai-lbl">项目 ID</div>
        <div className="ai-field"><input aria-label="项目 ID" value={config.projectId} autoComplete="off" spellCheck={false}
          placeholder="my-cloud-project" onChange={event => patch({ projectId: event.target.value.trim() })} /></div>
      </div>
      <div>
        <div className="ai-lbl">区域</div>
        <div className="ai-field"><input aria-label="区域" value={config.location} autoComplete="off" spellCheck={false}
          placeholder="global 或 us-central1" onChange={event => patch({ location: event.target.value.trim() })} /></div>
      </div>
    </div> : <p className="ai-hint">请使用 Vertex AI Express 模式的密钥，无需填写项目和区域。</p>}
  </>;
}

function memoryStore() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
}
function readStoredSettings() {
  let storage: Storage;
  try { storage = localStorage; }
  catch { throw configError('storage_unavailable', 'aiConfig'); }
  const config = readAiConfigForEditing(storage);
  let vault: CredentialVault, credentials: VaultSnapshot;
  try {
    vault = new CredentialVault(sessionStorage, storage);
    credentials = vault.snapshot(config.channels.map(credentialId));
  } catch { throw configError('credential_unavailable', 'channel.credentials'); }
  return { draft: storedDraft(config, credentials), vault, credentials, notice: '' };
}
function initial(): { draft: Draft; credentials: VaultSnapshot; vault?: CredentialVault; notice: string } {
  try {
    return readStoredSettings();
  } catch (error) {
    const safe = safeAiError(error);
    const rule = safe.details?.configRule;
    const reason = rule ? safe.message.split('\n')[0] : '无法完整读取本地 AI 配置。';
    const recovery = rule === 'storage_unavailable' || rule === 'credential_unavailable'
      ? '请允许此网站使用浏览器存储，再关闭并重新打开设置。'
      : '请用保存配置时的版本打开，或从可信的浏览器站点数据备份恢复。请勿清除站点数据。';
    const notice = reason + '为避免覆盖原数据，已暂停保存，未写入任何更改。' + recovery;
    return { credentials: [], draft: { config: defaultAiConfig(), keys: {}, remember: {}, presets: {} }, notice };
  }
}
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function useAiSettingsDraft(create: () => ReturnType<typeof initial> = initial) {
  const [start] = useState(create);
  const [saved, setSaved] = useState<Draft>(() => clone(start.draft));
  const [draft, setDraft] = useState<Draft>(() => clone(start.draft));
  const credentials = useRef(start.credentials);
  const [saving, setSaving] = useState(false);
  const [reloadReason, setReloadReason] = useState('');
  const repair = useMemo(() => create === initial ? AiConfigSchema.safeParse(saved.config).error?.issues[0] : undefined, [create, saved]);
  return { credentials, start, saved, setSaved, draft, setDraft, saving, setSaving, reloadReason, setReloadReason, repair };
}
export function AiConnections(props: {
  timeoutSeconds: number;
  workspace: ReturnType<typeof useAiSettingsDraft>;
} & ({ page: 'dedicated'; modelLabel: string; onClear: () => void } | {
  page: 'channels' | 'routing';
  initialChannelId?: string;
  navigate: (page: SettingsPage) => void;
  onChannelName: (name: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
})) {
  const { timeoutSeconds, workspace, page } = props;
  const dedicated = page === 'dedicated';
  const modelLabel = dedicated ? props.modelLabel : '默认模型 ID';
  const { onDirtyChange, editing, onEditingChange, onChannelName, navigate } = dedicated ? {} : props;
  const desktop = useDesktopFeedback();
  const { start, draft, setDraft, saved, setSaved, saving, setSaving, reloadReason, setReloadReason } = workspace;
  const [selectedId, setSelectedId] = useState((dedicated ? undefined : props.initialChannelId) ?? draft.config.channels[0]?.id ?? '');
  const [showKey, setShowKey] = useState(false);
  const [urlEditing, setUrlEditing] = useState<Record<string, boolean>>({});
  const [manual, setManual] = useState<Partial<Record<ModelRoute, boolean>>>(() => {
    const path = workspace.repair?.path;
    return path?.[0] === 'routes' && path[2] === 'modelId' ? { [String(path[1])]: true } : {};
  });
  const [spinStage, setSpinStage] = useState<ModelRoute>();
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [confirm, setConfirm] = useState<{ kind: 'delete'; id: string } | { kind: 'preset'; id: string; preset: PresetId }>();
  const [notice, setNoticeText] = useState(start.notice);
  const [noticeLevel, setNoticeLevel] = useState<FeedbackLevel>(start.notice ? 'err' : 'info');
  const [catalog] = useState(() => new ModelCatalog(undefined, dedicated ? 'assistant' : 'story'));
  const lists = useSyncExternalStore(catalog.subscribe, catalog.getSnapshot);
  const active = useRef<{id: string; controller: AbortController} | undefined>(undefined);
  const { config } = draft;
  const repairs = useMemo(() => workspace.repair ? AiConfigSchema.safeParse(config).error?.issues : undefined, [workspace.repair, config]);
  const channel = config.channels.find((item) => item.id === selectedId);
  // Keep the field mounted while editing, even after the first valid keystroke.
  const savedModel = !dedicated && saved.config.channels.find(item => item.id === selectedId)?.defaultModel;
  const repairingDefault = Boolean(savedModel && !modelIdSchema.safeParse(savedModel).success);
  const repairField = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const field = repairField.current;
    const body = field?.closest('.modal-body');
    if (desktop || !field || !body) return;
    const observer = new ResizeObserver(() => {
      if (field.matches(':focus-within')) field.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [desktop, page, selectedId, editing, repairingDefault]);
  useEffect(() => { onChannelName?.(channel?.name || '新渠道'); }, [channel?.name, onChannelName]);
  function setNotice(message: string, level: FeedbackLevel = 'err') { setNoticeText(message); setNoticeLevel(level); }

  // —— 未保存修改计数 ——
  const changeCount = useMemo(() => {
    let count = 0;
    const ids = new Set([...saved.config.channels.map((item) => item.id), ...config.channels.map((item) => item.id)]);
    for (const id of ids) {
      const before = saved.config.channels.find((item) => item.id === id), after = config.channels.find((item) => item.id === id);
      if (!before || !after) { count++; continue; }
      for (const field of ['name', 'protocol', 'baseUrl', 'vertex', 'generationRoute', 'defaultModel', 'parameters', 'compatibility'] as const)
        if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) count++;
      if ((saved.keys[id] ?? '') !== (draft.keys[id] ?? '')) count++;
      if (Boolean(saved.remember[id]) !== Boolean(draft.remember[id])) count++;
    }
    for (const [stage] of stages) if (JSON.stringify(saved.config.routes[stage]) !== JSON.stringify(config.routes[stage])) count++;
    return count;
  }, [saved, draft, config]);
  const dirty = changeCount > 0;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => () => { active.current?.controller.abort(); catalog.dispose(); }, [catalog]);

  // —— 路由工具 ——
  const routeOf = (stage: ModelRoute) => selectedModelRoute(config, stage);
  const follows = (stage: ModelRoute) => stage !== 'story' && config.routes[stage as Optional].mode !== 'independent';
  const effectiveModel = (route: { channelId: string; modelId: string }) =>
    effectiveRouteModel(config, route);
  const usedBy = (id: string) => stages.filter(([stage]) => !follows(stage) && routeOf(stage).channelId === id).map(([stage]) => short[stage]);

  // —— 阻止保存的问题（缺密钥只提醒，不阻止） ——
  const problems = useMemo(() => {
    const list: string[] = [];
    for (const item of config.channels) {
      const name = item.name.trim() || '未命名渠道';
      if (!draft.presets[item.id]) list.push(`「${name}」还没选服务商`);
      else if (!validEndpoint(item.baseUrl)) list.push(`「${name}」的服务地址无效`);
      if (!item.name.trim()) list.push('渠道名称不能为空');
    }
    const story = config.routes.story;
    if (config.channels.length && (!story.channelId || !effectiveModel(story))) list.push('正文生成还没选模型');
    for (const [stage, label] of stages.slice(1)) {
      const route = config.routes[stage as Optional];
      if (route.mode === 'independent' && (!route.channelId || !effectiveModel(route))) list.push(`${label}选了「单独指定」但还没选模型`);
    }
    return list;
  }, [config, draft.presets]);

  // —— 修改草稿 ——
  function update(mutator: (next: Draft) => void) {
    setDraft((current) => { const next = clone(current); mutator(next); return next; });
    if (noticeLevel === 'ok') setNotice('', 'info');
  }
  function patchChannel(id: string, values: Partial<Channel>) {
    update((next) => {
      const current = next.config.channels.find((item) => item.id === id);
      if (!current) return;
      if (values.baseUrl !== undefined && credentialScope(current.baseUrl) !== credentialScope(values.baseUrl))
        next.keys[id] = '';
      Object.assign(current, values);
    });
  }
  function patchVertex(target: Channel, values: Partial<VertexConfig>) {
    const previous = target.vertex ?? defaultVertex;
    const changedAuth = values.auth !== undefined && values.auth !== previous.auth;
    const vertex = { ...(changedAuth ? defaultVertex : previous), ...values };
    if (changedAuth) setShowKey(false);
    update(next => {
      const current = next.config.channels.find(item => item.id === target.id)!;
      current.vertex = vertex;
      current.baseUrl = vertexBaseUrl(vertex);
      if (changedAuth) {
        next.keys[target.id] = '';
        next.remember[target.id] = false;
      }
    });
  }
  function draftVault(target: Channel) {
    const vault = new CredentialVault(memoryStore(), memoryStore());
    vault.set(credentialId(target), draft.keys[target.id] ?? '');
    return vault;
  }
  function canConnect(target: Channel) {
    return Boolean(draft.presets[target.id] && validEndpoint(target.baseUrl) && draft.keys[target.id]?.trim()
      && (target.protocol !== 'vertex' || vertexConfigValid(target.vertex)));
  }
  function canLoad(id: string) {
    const target = config.channels.find((item) => item.id === id);
    return Boolean(target && target.protocol !== 'vertex' && canConnect(target));
  }
  function loadModels(id: string, force = false, stage?: ModelRoute) {
    const target = config.channels.find((item) => item.id === id);
    if (!target || !canLoad(id)) return;
    if (stage) setSpinStage(stage);
    void catalog.load(target, draftVault(target), timeoutSeconds, force).finally(() => setSpinStage((current) => current === stage ? undefined : current));
  }
  // 编辑地址或密钥后自动获取模型列表（只读列表，不产生费用）。
  const selectedKey = channel ? JSON.stringify([channel.id, channel.protocol, channel.baseUrl, channel.vertex, draft.keys[channel.id], draft.presets[channel.id]]) : '';
  const savedKey = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!channel) return;
    const previous = savedKey.current[channel.id];
    savedKey.current[channel.id] = selectedKey;
    if (previous === undefined || previous === selectedKey) return;
    catalog.remove(channel.id);
    if (active.current?.id === channel.id) { active.current.controller.abort(); active.current = undefined; }
    setTests((current) => { const next = { ...current }; delete next[channel.id]; return next; });
    if (reloadReason || !canLoad(channel.id)) return;
    const timer = setTimeout(() => loadModels(channel.id), 600);
    return () => clearTimeout(timer);
  }, [selectedKey, reloadReason]);

  // 打开设置本身不联网：只有改了地址或密钥、点开模型下拉、或点「获取模型」「刷新」时才读取模型列表。

  function addChannel() {
    const created = { ...newChannel(), name: '新渠道', baseUrl: '' };
    update((next) => {
      next.config.channels.push(created);
      next.keys[created.id] = ''; next.remember[created.id] = true; next.presets[created.id] = '';
      if (!next.config.routes.story.channelId) next.config.routes.story = { channelId: created.id, modelId: '' };
    });
    setSelectedId(created.id); onEditingChange?.(true); setShowKey(false);
  }
  function applyPreset(id: string, preset: PresetId) {
    const target = config.channels.find((item) => item.id === id);
    if (!target) return;
    const before = draft.presets[id], chosen = presetById(preset), previous = before ? presetById(before) : undefined;
    const autoName = !target.name.trim() || target.name === '新渠道' || (previous && target.name === previous.name);
    const baseUrl = preset === 'compat' ? (before === 'compat' ? target.baseUrl : '') : chosen.url;
    const switchesVertex = preset === 'vertex' || before === 'vertex';
    if (switchesVertex) setShowKey(false);
    update((next) => {
      if (target.baseUrl !== baseUrl || switchesVertex) next.keys[id] = '';
      if (switchesVertex) next.remember[id] = preset !== 'vertex';
      next.presets[id] = preset;
      next.config.channels = next.config.channels.map((item) => item.id !== id ? item : {
        ...item, protocol: chosen.protocol, baseUrl, defaultModel: '', ...(autoName ? { name: chosen.name } : {}),
        ...(preset === 'vertex' ? { vertex: { ...defaultVertex }, generationRoute: 'direct' as const } : { vertex: undefined }),
        ...(item.protocol !== chosen.protocol ? { compatibility: { temperature: true, maxOutputTokens: true, jsonMode: false, cotMode: 'confirmation' as const, cotModels: [] } } : {}),
      });
      // 换了服务商，原先在这个渠道上选的模型不再适用。
      for (const [stage] of stages) {
        const route = next.config.routes[stage];
        if ('channelId' in route && route.channelId === id) route.modelId = '';
        // 跟随正文时保留着的「上次单独指定」也一样：只清掉指向这个渠道的旧模型，渠道本身和其他阶段不动。
        if ('independent' in route && route.independent?.channelId === id) route.independent = { channelId: id, modelId: '' };
      }
    });
    catalog.remove(id);
    setTests((current) => { const next = { ...current }; delete next[id]; return next; });
    setUrlEditing((current) => ({ ...current, [id]: false }));
  }
  function choosePreset(id: string, preset: PresetId) {
    const target = config.channels.find((item) => item.id === id);
    if (!target || draft.presets[id] === preset) return;
    if (draft.presets[id] === 'compat' && target.baseUrl.trim() && preset !== 'compat') { setConfirm({ kind: 'preset', id, preset }); return; }
    applyPreset(id, preset);
  }
  function removeDraftChannel(id: string) {
    update((next) => {
      next.config = removeChannel(next.config, id);
      delete next.keys[id]; delete next.remember[id]; delete next.presets[id];
    });
    const rest = config.channels.filter((item) => item.id !== id);
    setShowKey(false);
    setSelectedId(rest[0]?.id ?? ''); onEditingChange?.(false);
  }
  function setRoute(stage: ModelRoute, values: { channelId?: string; modelId?: string }) {
    update((next) => {
      if (stage === 'story') next.config.routes.story = { ...next.config.routes.story, ...values };
      else {
        const route = next.config.routes[stage as Optional];
        const current = route.mode === 'independent' ? route : route.independent ?? { channelId: '', modelId: '' };
        next.config.routes[stage as Optional] = { mode: 'independent', channelId: current.channelId, modelId: current.modelId, ...values };
      }
    });
  }
  function setFollow(stage: Optional, follow: boolean) {
    update(next => { next.config = setModelRouteFollow(next.config,stage,follow); });
  }

  // —— 保存 / 放弃 ——
  const [confirmReload, setConfirmReload] = useState(false);
  const legacyConflict = useRef<LegacyReceiptConflict | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function save() {
    if (saving || reloadReason) return;
    if (problems.length) { setNotice(problems[0], 'warn'); return; }
    const checked = AiConfigSchema.safeParse(config);
    if (!checked.success) { setNotice('配置无效。请核对以下设置。' + configIssue(config, checked.error.issues[0]).message); return; }
    const vault = start.vault;
    if (!vault) { setNotice('保存失败，请检查浏览器存储权限或空间后重试。'); return; }
    setNotice('', 'info');
    setSaving(true);
    try {
      const committed = await withAiSaveLock((publish, registerUndo) => {
        if (!mounted.current) return;
        const latest = readAiConfigForEditing(localStorage);
        const candidates = [...latest.channels, ...config.channels, ...saved.config.channels];
        const ids = new Set(candidates.map(credentialId));
        const credentials = vault.snapshot(ids);
        const merged = mergeAiDraft(saved, draft, storedDraft(latest, credentials), workspace.credentials.current, credentials);
        // A provider or authentication switch changes the credential slot, even with the same channel ID.
        const channels = merged.draft.config.channels;
        const retained = new Set(channels.map(credentialId));
        const remove = new Set(candidates.filter(item => merged.remove.includes(item.id)
          || merged.write.includes(item.id) && !retained.has(credentialId(item))).map(credentialId));
        const write = channels.filter(item => merged.write.includes(item.id)).map(item => {
          const key = merged.draft.keys[item.id] || null;
          const remember = merged.draft.remember[item.id];
          return { id: credentialId(item), persistent: remember ? key : null, session: remember ? null : key };
        });
        // Snapshot both physical locations before touching either. Other channels need no write or rollback.
        const touched = new Set([...remove, ...write.map(item => item.id)]);
        const before = credentials.filter(item => touched.has(item.id));
        const restoreConfig = captureAiConfigUndo(localStorage);
        registerUndo(() => {
          const result = vault.restore(before);
          const configRestored = restoreConfig();
          if (!result.restored) {
            const affected = result.failedIds.map(id => candidates.find(item => credentialId(item) === id)?.name || '未命名渠道');
            return `保存失败：浏览器存储没能完全恢复或核验，请检查密钥存储状态（${affected.join('、')}）${configRestored ? '' : '及渠道配置'}。`;
          }
          if (!configRestored) return '保存失败：浏览器无法恢复原配置。';
        });
        for (const id of remove) vault.delete(id);
        for (const item of write) vault.set(item.id, item.session ?? item.persistent ?? '', item.persistent !== null);
        saveAiConfig(localStorage, merged.draft.config);
        publish();
        for (const id of merged.remove) clearGenerationRelayProbe(id);
        for (const channel of merged.draft.config.channels) observeGenerationRelayAddress(channel);
        const savedCredentials = credentials.filter(item => !touched.has(item.id)).concat(write);
        return { merged, savedCredentials };
      });
      if (!committed) return;
      const { merged, savedCredentials } = committed;
      for (const id of merged.remove) catalog.remove(id);
      workspace.credentials.current = savedCredentials;
      legacyConflict.current = undefined;
      setSaved(merged.draft); setDraft(clone(merged.draft));
      if (!merged.draft.config.channels.some(item => item.id === selectedId)) {
        setSelectedId(merged.draft.config.channels[0]?.id ?? ''); onEditingChange?.(false);
      }
      const incomplete = merged.draft.config.channels.find(item => item.protocol === 'vertex' && !vertexConfigValid(item.vertex));
      const missing = merged.draft.config.channels.find(item => !merged.draft.keys[item.id]);
      if (incomplete) setNotice(`已保存。请补全「${incomplete.name}」的项目 ID 和区域后再使用。`, 'warn');
      else setNotice(missing ? `已保存。「${missing.name}」还没填${credentialLabel(missing)}，这个渠道暂时不能使用。` : '已保存，下一次生成开始生效。', missing ? 'warn' : 'ok');
    } catch (error) {
      if (error instanceof AiReloadRequired) setReloadReason(error.message);
      legacyConflict.current = error instanceof LegacyReceiptConflict ? error : undefined;
      setNotice(error instanceof AiConfigConflict || error instanceof AiSaveFailure ? error.message : '保存失败：无法读取密钥存储或最新配置，尚未写入密钥或配置。请检查浏览器存储权限后重试。');
    } finally { setSaving(false); }
  }
  async function discard() {
    if (legacyConflict.current) {
      setSaving(true);
      try {
        await legacyConflict.current.reconcile();
        legacyConflict.current = undefined;
      } catch {
        setNotice('同步标记未能核验。编辑已保留，请检查浏览器存储权限后重新读取。');
        return;
      } finally { setSaving(false); }
    }
    const current = initial();
    if (!current.vault) { setNotice(current.notice); return; }
    loadDraft(current);
  }

  async function confirmReadLatest() {
    setConfirmReload(false);
    setSaving(true);
    try {
      const current = await readLatestAiSettings(readStoredSettings);
      // A confirmed read starts a fresh editor snapshot, just like reopening settings.
      for (const id of Object.keys(lists)) catalog.remove(id);
      savedKey.current = {};
      active.current?.controller.abort();
      active.current = undefined;
      setTests({});
      loadDraft(current);
      setReloadReason('');
    } catch {
      setReloadReason('最新配置、密钥或同步标记读取失败。当前草稿已保留，请检查浏览器存储权限后重新读取。');
    } finally { setSaving(false); }
  }

  function loadDraft(current: { draft: Draft; credentials: VaultSnapshot }) {
    workspace.credentials.current = current.credentials;
    setShowKey(false);
    setSaved(current.draft); setDraft(clone(current.draft));
    if (!current.draft.config.channels.some((item) => item.id === selectedId)) { setSelectedId(current.draft.config.channels[0]?.id ?? ''); onEditingChange?.(false); }
    setNotice('已放弃未保存的修改，已载入最新配置。', 'info');
  }

  // —— 测试回复（真实调用一次模型） ——
  function replyModel(id: string) {
    const target = config.channels.find(item => item.id === id);
    if (dedicated) return target?.defaultModel ?? '';
    if (target?.protocol === 'vertex' && target.defaultModel) return target.defaultModel;
    const routed = stages.map(([stage]) => routeOf(stage)).find((route) => route.channelId === id && effectiveModel(route));
    return (routed && effectiveModel(routed)) || target?.defaultModel || lists[id]?.models[0] || '';
  }
  async function testReply(id: string) {
    const target = config.channels.find((item) => item.id === id);
    if (!target || active.current) return;
    const model = replyModel(id);
    if (!model) { setTests((current) => ({ ...current, [id]: { model, status: 'err', text: '还没有可用的模型：先让模型列表出现，或在上方为某个阶段选好模型。' } })); return; }
    const controller = new AbortController();
    active.current = {id, controller};
    setTests((current) => ({ ...current, [id]: { model, status: 'loading', text: `正在用 ${model} 发一条测试消息…` } }));
    try {
      const result = await testChannel(target, model, draftVault(target), controller.signal, timeoutSeconds, dedicated);
      if (active.current?.controller !== controller) return;
      const message = `用 ${model} 收到了回复，游戏回合未运行。`;
      setTests((current) => ({ ...current, [id]: { model, status: 'ok',
        text: dedicated ? message : [message, ...result.diagnostics].join(' '),
        detail: dedicated ? result.diagnostics.join(' ') : undefined } }));
    } catch (error) {
      if (active.current?.controller === controller) setTests((current) => ({ ...current, [id]: { model, status: 'err', text: safeAiError(error).message } }));
    } finally {
      if (active.current?.controller === controller) active.current = undefined;
    }
  }

  // —— 渲染 ——
  // 列表错误信息较长（含尝试过的地址等），卡片里只显示原因，完整内容放在悬停提示里。
  const brief = (message: string) => message.replace(/^本次获取失败：(保留的错误（可能来自此前候选）：)?/, '').split(' 最后尝试')[0];
  function channelStatus(id: string): { tone: 'ok' | 'err' | 'loading' | 'idle'; title: string; text: string; detail?: string } {
    const previous = tests[id], list = lists[id];
    const model = replyModel(id);
    const test = previous?.model === model ? previous : undefined;
    if (previous && !test && model) {
      if (previous.status === 'loading') return { tone: 'loading', title: '正在测试…', text: `正在等待 ${previous.model} 的回复；当前模型 ${model} 尚未测试。` };
      if (list?.status !== 'loading' && list?.status !== 'error')
        return { tone: 'idle', title: '尚未测试当前模型', text: `尚未测试 ${model} 的回复。`, detail: list?.message };
    }
    if (test?.status === 'loading') return { tone: 'loading', title: '正在测试…', text: test.text };
    if (list?.status === 'loading') return { tone: 'loading', title: '正在连接…', text: '正在获取模型列表（不产生费用）…' };
    if (test?.status === 'err') return { tone: 'err', title: '测试失败', text: test.text };
    if (test?.status === 'ok') return { tone: 'ok', title: '测试回复成功', text: test.text, detail: [test.detail, list?.message].filter(Boolean).join(' ') };
    if (list?.status === 'error') return { tone: 'err', title: '模型列表连接失败', text: brief(list.message) + ' 可手动填写模型 ID。', detail: list.message };
    if (list && (list.status === 'ready' || list.status === 'empty')) return { tone: 'ok', title: '模型列表连接正常', text: list.message };
    if (!draft.presets[id]) return { tone: 'idle', title: '未完成', text: '先选一个服务商。' };
    const target = config.channels.find(item => item.id === id);
    if (target?.protocol === 'vertex') {
      const text = !vertexConfigValid(target.vertex) ? '请填写 Google Cloud 项目 ID 和区域。'
        : !draft.keys[id] ? `请填写${credentialLabel(target)}。`
        : !model ? '请填写模型 ID。' : `点击「测试回复」检查 ${model} 是否可用。`;
      return { tone: 'idle', title: '尚未测试', text };
    }
    if (!draft.keys[id]?.trim()) return { tone: 'idle', title: '尚未连接', text: '粘贴密钥后会自动获取模型（不产生费用）。' };
    return { tone: 'idle', title: '尚未检查连接', text: '点「获取模型」检查连接并读取模型列表（不产生费用）。' };
  }
  const listCount = (id: string) => lists[id]?.models.length ?? 0;

  function stageRow([stage, label, hint, frequency]: typeof stages[number]) {
    const issue = repairs?.find(item => item.path[0] === 'routes' && item.path[1] === stage);
    const follow = follows(stage);
    const source = stage === 'story' ? '' : short[followTargets[routeDefaults[stage]]];
    const route = routeOf(stage);
    const routeChannel = config.channels.find((item) => item.id === route.channelId);
    const model = effectiveModel(route);
    const list = routeChannel ? lists[routeChannel.id] : undefined;
    const loading = list?.status === 'loading';
    const options = (list?.models ?? []).map((item) => ({ value: item, label: item }));
    if (model && !options.some((option) => option.value === model)) options.unshift({ value: model, label: list?.models.length ? `${model}（手动）` : model });
    return <div data-model-route={stage} className={`ai-use ${follow ? 'is-follow' : ''}`} key={stage}>
      <div className="ai-use-name"><strong>{label}</strong><small>{hint}</small></div>
      <span className="ai-frequency">{frequency}</span>
      <div className="ai-use-controls">{stage === 'story' ? <span className="ai-pill">必填</span> : <div className="ai-seg" role="group" aria-label={`${label}模型来源`}>
        <button type="button" aria-pressed={follow} onClick={() => setFollow(stage as Optional, true)}>跟随{source}</button>
        <button type="button" aria-pressed={!follow} onClick={() => setFollow(stage as Optional, false)}>单独指定</button>
      </div>}
      {follow ? <p className="ai-inherit">跟随{source} · {routeChannel?.name || '未设置'} / {model || '未选模型'}</p> : <div className="ai-route-pick">
        <div className="ai-route-channel">
          <ThemedSelect label={`${label}渠道`} value={routeChannel ? route.channelId : ''}
            hint={config.channels.length ? undefined : '请先到「渠道与密钥」添加渠道。'}
            options={[{ value: '', label: '① 选择渠道' }, ...config.channels.map((item) => ({ value: item.id, label: `${item.name || '未命名渠道'}` }))]}
            onChange={(channelId) => { if (channelId !== route.channelId) setRoute(stage, { channelId, modelId: '' }); if (channelId && !lists[channelId]) loadModels(channelId, false, stage); }} />
        </div>
        {routeChannel?.protocol === 'vertex' ? <div className="ai-field ai-route-vertex">
          <input aria-label={`${label}模型 ID`} value={route.modelId} spellCheck={false}
            placeholder={routeChannel.defaultModel ? `默认 · ${routeChannel.defaultModel}` : '填写模型 ID'}
            onChange={event => setRoute(stage, { modelId: event.target.value.trim() })} />
        </div> : <>
        <div className={`ai-route-model ${routeChannel && !model ? 'is-missing' : ''}`}>
          <ThemedSelect label={`${label}模型`} value={model} searchable disabled={!routeChannel}
            options={options.length ? options : [{ value: '', label: routeChannel ? '② 选择模型' : '先选渠道' }]}
            onOpen={() => { if (routeChannel && !list) loadModels(routeChannel.id, false, stage); }}
            onChange={(modelId) => { if (modelId) setRoute(stage, { modelId }); }} />
        </div>
        <button type="button" className={`ai-refresh ${loading && spinStage === stage ? 'is-spinning' : ''}`} aria-label={`刷新${label}模型`}
          title="刷新这个渠道的模型列表（不产生费用）" disabled={!routeChannel || loading || !canLoad(routeChannel.id)}
          onClick={() => routeChannel && loadModels(routeChannel.id, true, stage)}>↻</button>
        <div className="ai-route-foot">
          {!config.channels.length && <span className="ai-hint warn">还没有渠道，请先到「渠道与密钥」添加渠道。</span>}
          {routeChannel && !canLoad(routeChannel.id) && <span className="ai-hint warn">这个渠道还没填好地址或密钥，请到「渠道与密钥」补全。</span>}
          {routeChannel && list?.status === 'error' && <span className="ai-hint err" role="status">{list.message}</span>}
          <button type="button" className="ai-link" disabled={!routeChannel} aria-expanded={Boolean(manual[stage])}
            onClick={() => setManual((current) => ({ ...current, [stage]: !current[stage] }))}>列表里没有？手动填写{label}模型 ID</button>
          {manual[stage] && routeChannel && <input className="ai-manual" aria-label={`${label}模型 ID`} value={route.modelId} spellCheck={false}
            placeholder="例如 deepseek-chat" onChange={(event) => setRoute(stage, { modelId: event.target.value.trim() })} />}
        </div></>}
      </div>}
      {issue && <div className="ai-repair">
        <p role="alert" className="ai-hint warn">{configIssue(config, issue).message.split('\n')[0]}</p>
        {follow && issue.path[2] === 'independent' && <button type="button" className="ai-btn ghost" onClick={() => update(next => {
          const row = next.config.routes[stage];
          if ('independent' in row) delete row.independent;
        })}>清除失效的独立配置</button>}
      </div>}
      </div>
    </div>;
  }

  function editor() {
    if (!channel) return <section className="ai-card ai-editor"><p className="ai-hint">还没有渠道。点「＋ 添加渠道」开始。</p></section>;
    const issue = repairs?.find(item => item.path[0] === 'channels' && item.path[1] === config.channels.indexOf(channel));
    const preset = draft.presets[channel.id];
    const defaultIssue = repairingDefault && channel.defaultModel ? modelIdSchema.safeParse(channel.defaultModel).error?.issues[0] : undefined;
    const dependent = repairingDefault ? stages.filter(([stage]) => {
      const route = config.routes[stage];
      return 'channelId' in route && route.channelId === channel.id && !route.modelId;
    }).map(([, label]) => label) : [];
    const vertex = channel.protocol === 'vertex' ? channel.vertex ?? defaultVertex : undefined;
    const keyLabel = vertex?.auth === 'oauth' ? credentialLabel(channel) : 'API 密钥';
    const chosen = preset ? presetById(preset) : undefined;
    const status = channelStatus(channel.id);
    const locked = Boolean(chosen?.official) && !urlEditing[channel.id];
    const address = classifyAiAddress(channel.baseUrl);
    const urlOk = address !== undefined;
    const localOnly = address === 'local';
    const publicHttp = address === 'public-http';
    const routeLocked = isDirectOnlyAiAddress(address);
    const loopbackPreset = preset === 'local' && !routeLocked;
    const origin = globalThis.location;
    const canRouteThroughSite = urlOk && isOpenAiCompatible(channel.protocol) && origin && /^https?:$/.test(origin.protocol)
      && relayTarget(compatibleBase(channel.baseUrl) + '/chat/completions', origin.origin, 'POST');
    const modelField = <div ref={repairingDefault ? repairField : undefined} className={repairingDefault ? 'ai-default-repair' : undefined}>
      <div className="ai-lbl">{modelLabel}</div>
      <div className={`ai-field${defaultIssue ? ' is-bad' : ''}`}>
        <input aria-label={modelLabel} aria-invalid={defaultIssue ? true : undefined} value={channel.defaultModel} spellCheck={false}
          placeholder={vertex ? '例如 gemini-2.5-flash' : '重新填写或清除'}
          onChange={event => patchChannel(channel.id, { defaultModel: repairingDefault ? event.target.value : event.target.value.trim() })} />
        {repairingDefault && <button type="button" className="ai-show" aria-label="清除默认模型" disabled={!channel.defaultModel}
          onClick={() => patchChannel(channel.id, { defaultModel: '' })}>清除</button>}
      </div>
      {defaultIssue && <p role="alert" className="ai-hint err">{defaultIssue.code === 'too_big'
        ? `模型 ID 过长，最多 ${defaultIssue.maximum} 个字符。`
        : modelIssue(channel.defaultModel) === 'model_whitespace' ? configRules.model_whitespace : '请移除模型 ID 中的控制字符或不可见字符。'}</p>}
      {repairingDefault ? <p className="ai-hint">{dependent.length
        ? channel.defaultModel ? `清除后需为${dependent.join('、')}单独指定模型。`
          : <>请在<button type="button" className="ai-link" onClick={() => navigate?.('routing')}>模型分配</button>中为{dependent.join('、')}选择模型。</>
        : '可重新填写或清除，不影响各任务已指定的模型。'}</p>
        : <p className="ai-hint">填写可用的模型 ID。{!dedicated && '各任务也可在「模型分配」中单独指定。'}</p>}
    </div>;
    return <section className="ai-card ai-editor" aria-label={`编辑渠道：${channel.name || '未命名渠道'}`}>
      <div className="ai-ed-hd">
        <input className="ai-name" aria-label="渠道名称" value={channel.name} onChange={(event) => patchChannel(channel.id, { name: event.target.value })} />
        {props.page === 'dedicated'
          ? <button type="button" className="ai-del" onClick={props.onClear}>清除专属配置</button>
          : <button type="button" className="ai-del" onClick={() => setConfirm({ kind: 'delete', id: channel.id })}>删除渠道</button>}
      </div>
      {issue && issue.path[2] !== 'defaultModel' && <p className="ai-hint warn" role="alert">{configIssue(config, issue).message.split('\n')[0]}
        {issue.path[2] === 'baseUrl' && '更换服务地址后可能需要重新填写密钥。'}</p>}
      <div className="ai-lbl">服务商 <em>选好后地址和接口格式自动填写</em></div>
      <div className="ai-presets" role="group" aria-label="服务商">
        {presets.map((item) => <button type="button" key={item.id} className="ai-preset" aria-pressed={preset === item.id} aria-label={item.label} title={`${item.label}（${item.sub}）`}
          onClick={() => choosePreset(channel.id, item.id)}>
          <b>{item.label}</b>
          <span className="ai-preset-note">{item.sub}</span>
        </button>)}
      </div>
      {!preset ? <p className="ai-first">先选一个服务商。用中转站或其他第三方服务，选「OpenAI 兼容」。</p> : <>
        {vertex && <VertexAuth config={vertex} patch={values => patchVertex(channel, values)} />}
        {!vertex && repairingDefault && modelField}
        <div className="ai-grid2">
          {vertex ? modelField : <div>
            <div className="ai-lbl">服务地址</div>
            <div className={`ai-field ${channel.baseUrl && !urlOk ? 'is-bad' : ''}`}>
              <input aria-label="服务地址" type="url" value={channel.baseUrl} readOnly={locked} spellCheck={false}
                placeholder={preset === 'compat' ? 'https://…/v1 或 http://…/v1' : chosen?.url} onChange={(event) => patchChannel(channel.id, { baseUrl: event.target.value.trim() })} />
            </div>
            {!channel.baseUrl ? <p className="ai-hint warn">请填写服务商文档中的基础地址，保留完整版本和产品路径。</p>
              : !urlOk ? <p className="ai-hint err">服务地址需使用 HTTP 或 HTTPS，不能包含凭证、查询参数或片段。</p>
              : chosen?.official ? (locked ? <p className="ai-hint">官方地址已自动填写 · <button type="button" className="ai-link" onClick={() => setUrlEditing((current) => ({ ...current, [channel.id]: true }))}>需要改地址？</button></p>
                : <p className="ai-hint">正在使用自定义地址。</p>)
              : preset === 'compat' ? <div className="ai-hint ai-format"><ThemedSelect label="接口格式" value={channel.protocol}
                  options={(['openai', 'anthropic', 'gemini', 'deepseek'] as Protocol[]).map((value) => ({ value, label: protocolNames[value] }))}
                  onChange={(value) => { if (value !== channel.protocol) patchChannel(channel.id, { protocol: value as Protocol, defaultModel: '',
                    compatibility: { temperature: true, maxOutputTokens: true, jsonMode: false, cotMode: 'confirmation', cotModels: [] } }); }} />
                  <span>服务商说明里没提就保持「OpenAI 兼容」</span></div>
              : <p className="ai-hint">{localOnly ? '局域网内运行的模型服务。' : publicHttp ? '正在使用自定义地址。' : '本机运行的模型服务（如 Ollama、LM Studio）。'}</p>}
          </div>}
          <div>
            <div className="ai-lbl">{keyLabel}</div>
            <div className="ai-field">
              <input aria-label={keyLabel} type={showKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={draft.keys[channel.id] ?? ''}
                placeholder={vertex ? `粘贴${keyLabel}` : loopbackPreset ? '本地服务一般不校验，可填 ollama' : '粘贴密钥后自动获取模型'} onChange={(event) => { const value = event.target.value; update((next) => { next.keys[channel.id] = value.trim(); }); }} />
              <button type="button" className="ai-show" onClick={() => setShowKey(!showKey)}>{showKey ? '隐藏' : '显示'}</button>
            </div>
            {preset === 'arkPlan' && <p className="ai-hint">请核对套餐允许的应用范围。通用游戏 API 调用请使用普通火山方舟及其密钥；套餐入口使用专属密钥。</p>}
            {loopbackPreset && <p className="ai-hint">本地服务一般不需要真实密钥，可以填一个占位值（如 ollama）。密钥会直接发给你填写的服务。</p>}
            {vertex?.auth === 'oauth' ? <p className="ai-hint">短期令牌仅保存在当前标签页，过期后请重新粘贴。请勿填写服务账号私钥。</p> : <>
            <label className="ai-switch">
              <input type="checkbox" role="switch" checked={draft.remember[channel.id] ?? true}
                onChange={(event) => { const checked = event.target.checked; update((next) => { next.remember[channel.id] = checked; }); }} />
              <span className="ai-sw" aria-hidden="true" />记住密钥
            </label>
            <p className="ai-hint">{draft.remember[channel.id] ?? true ? '关闭浏览器后仍保留。公共电脑请关闭。' : '只在本次打开期间保留，关闭浏览器后需要重新填写。'}</p>
            </>}
          </div>
        </div>
        {dedicated && !vertex && <div className="assistant-model">
          <div>
            <div className="ai-lbl">{modelLabel}</div>
            <div className="ai-field"><input aria-label={modelLabel} value={channel.defaultModel} spellCheck={false}
              placeholder="输入模型 ID 或从列表选择" onChange={event => patchChannel(channel.id, { defaultModel: event.target.value.trim() })} /></div>
          </div>
          {Boolean(listCount(channel.id)) && <ThemedSelect label="可用模型" searchable value={channel.defaultModel}
            options={lists[channel.id].models.map(value => ({ value, label: value }))}
            onChange={defaultModel => patchChannel(channel.id, { defaultModel })} />}
        </div>}
        {(routeLocked || canRouteThroughSite || channel.generationRoute === 'relay') && <>
          <label className={`ai-switch${routeLocked ? ' is-locked' : ''}`}>
            <input type="checkbox" checked={!routeLocked && channel.generationRoute === 'relay'} disabled={routeLocked} aria-describedby="ai-channel-relay-hint"
              onChange={event => patchChannel(channel.id, { generationRoute: event.target.checked ? 'relay' : 'direct' })} />
            <span className="ai-sw" aria-hidden="true" />通过本站中转发送生成请求
          </label>
          <p className="ai-hint" id="ai-channel-relay-hint">{localOnly
            ? '本站服务器无法访问你的局域网，此地址由浏览器直连。首次连接时，Chrome 会询问是否允许访问本地网络，请选择「允许」。Firefox、Safari 可能仍会拦截。'
            : publicHttp
              ? '本站中转仅支持 HTTPS，此地址由浏览器直连。'
              : '本渠道的普通生成和测试回复将使用选定路线。使用本站中转需在「跨域与网络」允许中转，本站服务器会处理本次的请求和密钥。'}</p>
          {publicHttp && <p className="ai-hint">浏览器默认会拦截 https 网页对 http 地址的请求。如需使用，请在 Chrome 或 Edge 中点击地址栏左侧图标 → 网站设置 → 将「不安全内容」改为「允许」，然后刷新页面。http 连接不加密，存在泄露风险，请自行承担。</p>}
        </>}
        <div className={`ai-connect is-${status.tone}`} role="status">
          <span className="ai-dot" aria-hidden="true" />
          <div className="ai-connect-txt"><b>{status.title}</b><span>{status.text}</span>
            {vertex && channel.compatibility.maxOutputTokens && <span>测试回复最多输出 {testTokenLimit(channel)} 个 Token，含思考用量。</span>}
            {status.detail && status.detail !== status.text && <details className="ai-connect-more"><summary>详细信息</summary><p>{status.detail}</p></details>}</div>
          <div className="ai-connect-acts">
            {!vertex && status.tone !== 'loading' && <button type="button" className="ai-btn" disabled={!canLoad(channel.id)} onClick={() => loadModels(channel.id, true)}>{lists[channel.id] ? '重新获取模型' : '获取模型'}</button>}
            {tests[channel.id]?.status === 'loading'
              ? <button type="button" className="ai-btn" onClick={() => { active.current?.controller.abort(); active.current = undefined; setTests((current) => ({ ...current, [channel.id]: { ...current[channel.id], status: 'err', text: '已取消测试，未提交任何游戏状态。' } })); }}>取消</button>
              : <button type="button" className="ai-btn" disabled={!canConnect(channel) || Boolean((vertex || dedicated) && !replyModel(channel.id)) || Boolean(active.current)} title="会真实调用一次模型，可能产生少量费用"
                onClick={() => void testReply(channel.id)}>测试回复（可能产生少量费用）</button>}
          </div>
        </div>
        <div className="ai-lbl">最大输出 <em>每次回复的 Token 上限。开启思考时，思考内容也会占用这个额度，设置过小可能导致正文被截断。</em></div>
        <OutputTokenLimit key={channel.id} value={channel.parameters.maxOutputTokens ?? defaultMaxOutputTokens}
          onChange={(maxOutputTokens) => patchChannel(channel.id, { parameters: { ...channel.parameters, maxOutputTokens } })} />
        {(channel.protocol === 'anthropic') && !channel.compatibility.maxOutputTokens && <p className="ai-hint warn">Claude 格式必须发送最大输出上限，请在高级设置里打开「发送最大输出上限」。</p>}
        <details className="ai-adv">
          <summary>高级设置（一般不用改）</summary>
          <div className="ai-adv-grid">
            <div>
              <div className="ai-lbl">Temperature <em>留空用服务默认，0～2</em></div>
              <input className="ai-temp" aria-label="Temperature" type="number" step="0.1" min="0" max="2" placeholder="服务默认"
                value={channel.parameters.temperature ?? ''} onChange={(event) => patchChannel(channel.id, { parameters: { ...channel.parameters,
                  temperature: event.target.value === '' ? undefined : event.target.valueAsNumber } })} />
            </div>
            <div className="ai-adv-toggles">
              {([['maxOutputTokens', '发送最大输出上限'], ['temperature', '发送 Temperature'], ['jsonMode', '使用原生 JSON 模式（动态世界、记忆）']] as const).map(([field, text]) =>
                <label className="ai-switch" key={field}>
                  <input type="checkbox" role="switch" checked={channel.compatibility[field]}
                    onChange={(event) => patchChannel(channel.id, { compatibility: { ...channel.compatibility, [field]: event.target.checked } })} />
                  <span className="ai-sw" aria-hidden="true" />{text}
                </label>)}
            </div>
            <div className="ai-adv-wide">
              <div className="ai-lbl">历史消息兼容 <em>个别服务报「消息格式错误」时再改</em></div>
              <div className="ai-chips" role="group" aria-label="历史消息兼容">
                {([['confirmation', '完整确认历史（推荐）'], ['off', '关闭'], ...(channel.compatibility.cotMode === 'prefix' ? [['prefix', '旧 Prefix 配置']] : [])] as [Channel['compatibility']['cotMode'], string][]).map(([value, text]) =>
                  <button type="button" key={value} className="ai-chip" aria-pressed={channel.compatibility.cotMode === value}
                    onClick={() => patchChannel(channel.id, { compatibility: { ...channel.compatibility, cotMode: value } })}>{text}</button>)}
              </div>
              <p className="ai-hint">项目自己的叙事规划始终启用；原生协议只在已确认支持时请求公开的思考摘要，不额外发送探测请求。</p>
            </div>
          </div>
        </details>
      </>}
    </section>;
  }

  if (!dedicated && !start.vault) return <div className="ai-conn">
    <section className="ai-card ai-editor">
      <h4>AI 配置暂时只读</h4>
      <p className="ai-hint warn" role="alert">{start.notice}</p>
    </section>
    <div className="ai-save-bar" data-draft={!notice && !reloadReason || undefined}><button type="button" className="primary" disabled>保存 AI 配置</button></div>
  </div>;
  const usage = new Map<string, { model: string; count: number }>();
  for (const [stage] of stages) {
    const route = routeOf(stage), model = effectiveModel(route);
    if (!route.channelId || !model) continue;
    const key = JSON.stringify([route.channelId, model]);
    usage.set(key, { model, count: (usage.get(key)?.count ?? 0) + 1 });
  }
  const blocked = repairs?.[0]?.path[2] === 'defaultModel' ? '渠道默认模型 ID 仍需修正'
    : repairs?.length ? configIssue(config, repairs[0]).message : problems[0];
  const confirmChannel = confirm ? config.channels.find((item) => item.id === confirm.id) : undefined;
  return (
    <div inert={saving || undefined} className={`ai-conn ${desktop ? 'is-desktop' : 'is-mobile'} ${!desktop && editing ? 'is-editing' : ''}`}>
      <fieldset className="ai-draft-fields" disabled={Boolean(reloadReason)}>
      {dedicated ? editor() : page === 'routing' ? <>
        <p className="ai-lede">每项 AI 任务可以跟随另一项，也可以单独指定渠道和模型。按调用频率安排：正文用好模型，次数多的任务放便宜模型。</p>
        <section className="route-summary"><div><h4>正在使用 {usage.size} 个模型</h4>
          {Array.from(usage, ([key, item]) => <span className="route-chip" key={key}><i aria-hidden="true" /><span>{item.model} · {item.count} 项</span></span>)}</div>
          <button type="button" onClick={() => update(next => {
            for (const [route] of stages) if (route !== 'story') next.config = setModelRouteFollow(next.config, route, true);
          })}>恢复默认跟随</button></section>
        {routingGroups.map(([group, rows]) => <section className="ai-uses" key={group}><h4>{group}</h4>{rows.map(stageRow)}</section>)}
        <h4>图片生成</h4><p>图片接口在 <button className="ai-link" onClick={() => navigate?.('images')}>文生图</button> 里配置。</p>
      </> : <>
      {(!editing || desktop) && <p className="ai-lede">游戏按渠道地址与中转设置选择连接方式。密钥保存在本机，不进存档。请求开始时会冻结渠道、模型、参数和密钥，改配置不影响正在进行的请求。</p>}
      <div className="ai-chan-wrap">
        {(desktop || !editing) && <section className="ai-chlist" aria-label="API 渠道列表">
          <h4>我的渠道{!desktop && ' · 点开编辑'}</h4>
          {config.channels.map((item) => {
            const status = channelStatus(item.id), used = usedBy(item.id);
            return <button type="button" key={item.id} className="ai-chi" aria-pressed={desktop && selectedId === item.id}
              aria-label={`编辑渠道：${item.name || '未命名渠道'}`} onClick={() => { setSelectedId(item.id); setShowKey(false); onEditingChange?.(true); }}>
              <span className="ai-chi-t"><span className="ai-chi-nm">{item.name || '未命名渠道'}</span>
                {draft.presets[item.id] && <span className="ai-pill">{protocolNames[item.protocol]}</span>}{!desktop && <span className="ai-arrow" aria-hidden="true">›</span>}</span>
              <span className="ai-chi-s"><span className={`ai-dot is-${status.tone}`} aria-hidden="true" />
                {status.tone === 'ok' ? `${status.title}${listCount(item.id) ? ` · ${listCount(item.id)} 个模型` : ''}` : status.tone === 'err' ? status.title : status.tone === 'loading' ? '正在连接…'
                  : !draft.presets[item.id] ? '未完成：先选服务商' : !draft.keys[item.id] ? `还没填${credentialLabel(item)}` : '尚未连接'}</span>
              {repairs?.some(issue => issue.path[0] === 'channels' && issue.path[1] === config.channels.indexOf(item)) &&
                <span className="ai-hint warn">需要修正</span>}
              <span className="ai-chi-s">{used.length ? `单独用于：${used.join(' · ')}` : '暂未被任何阶段使用'}</span>
            </button>;
          })}
          <button type="button" className="ai-chi ai-add" onClick={addChannel}>＋ 添加渠道</button>
        </section>}
        {(desktop || editing) && editor()}
      </div>
      <p className="field-hint">每项任务用哪个渠道和模型，在 <button type="button" className="ai-link" onClick={() => navigate?.('routing')}>模型分配</button> 里设置。AI 配置单独保存。</p></>}
      </fieldset>
      {!dedicated && <div className="ai-save-bar" data-draft={!notice && !reloadReason || undefined}>
        <Feedback role="status" level={reloadReason ? 'err' : notice ? noticeLevel : dirty ? 'warn' : 'info'} className="ai-save-msg" mobileAs="p">
          {reloadReason || notice || (!dirty && repairs?.length ? '当前为修复草稿，修正后请保存。' : dirty ? `有 ${changeCount} 处修改尚未保存${blocked ? `；${blocked}` : ''}` : desktop ? '设置本身不会发起生成请求。' : '')}
        </Feedback>
        <button type="button" className="ai-btn ghost" disabled={!dirty && !reloadReason}
          onClick={reloadReason ? () => setConfirmReload(true) : discard}>{reloadReason ? '重新读取最新配置' : '放弃修改'}</button>
        <button type="button" className="primary" disabled={Boolean(reloadReason) || !dirty || Boolean(blocked) || !start.vault} title={blocked} onClick={save}>保存 AI 配置</button>
      </div>}
      {confirmReload && <Dialog paperPalette tone="paper" eyebrow="CONNECTION SETTINGS" small title="重新读取最新配置？" feedback="warn" mobileVariant="confirm" onClose={() => setConfirmReload(false)}>
        <p>确认后，当前未保存的 AI 配置和密钥草稿将由浏览器中最新保存的值替换。你可以取消并保留草稿。</p>
        <div className="dialog-actions feedback-dialog-actions">
          <button type="button" onClick={() => setConfirmReload(false)}>取消</button>
          <button type="button" onClick={confirmReadLatest}>确认放弃草稿并重新读取</button>
        </div>
      </Dialog>}
      {confirm && confirmChannel && <Dialog paperPalette tone="paper" eyebrow="CONNECTION SETTINGS" small title={confirm.kind === 'delete' ? `删除「${confirmChannel.name || '未命名渠道'}」？` : '替换服务地址？'}
        feedback="warn" seal={confirm.kind === 'delete' ? '删' : '换'} mobileVariant="confirm" onClose={() => setConfirm(undefined)}>
        <p>{confirm.kind === 'delete'
          ? <>{usedBy(confirmChannel.id).length ? `它正被「${usedBy(confirmChannel.id).join('、')}」使用。使用该渠道的正文模型需要重新选择；受影响的任务改回各自的默认跟随。` : '这个渠道没有被任何阶段使用。'}密钥会一并删除。点「保存 AI 配置」后才真正生效，在那之前可以「放弃修改」。</>
          : '切换到官方服务商会把你填写的地址换成官方地址。'}</p>
        <div className="dialog-actions feedback-dialog-actions">
          <button type="button" onClick={() => setConfirm(undefined)}>取消</button>
          <button type="button" className="feedback-danger" onClick={() => {
            if (confirm.kind === 'delete') removeDraftChannel(confirm.id); else applyPreset(confirm.id, confirm.preset);
            setConfirm(undefined);
          }}>{confirm.kind === 'delete' ? '确认删除渠道' : '替换地址'}</button>
        </div>
      </Dialog>}
    </div>
  );
}
