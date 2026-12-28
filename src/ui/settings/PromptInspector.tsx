import { DialogHeading } from '../DialogHeading';
import { nativeLiteraryModule } from '../../prompts/literaryStory';
import { narrativeRange } from './model';
import { useEffect, useMemo, useRef, useState } from 'react';
import { editablePrompt, promptManifest } from '../../prompts/manifest';
import { activeOfficialIds, type MainWorldview } from '../../domain/worldbook/mainWorldbook';
import { moduleActivation } from '../../prompts/selection';
import { estimateTokens } from '../../prompts/statistics';
import { readPromptResource } from '../../prompts/loader';
import { inspectionStages } from '../../prompts/preview';
import type { AiStage } from '../../services/ai/configuration';
import { safeAiError } from '../../services/ai/errors';
import type { SaveRepository } from '../../services/storage/saveRepository';
import type { Settings } from './model';
import type { PromptModule } from '../../prompts/manifest';
import { parsePromptScheme, promptOverride, promptOverrides, savePromptOverrides } from '../../prompts/overrides';
import { usePromptInspector } from './usePromptInspector';
import { PromptRequestInspection, stages } from './PromptRequestInspection';
import { downloadPromptScheme } from './promptInspectorOutput';
import { PromptAssembly } from './PromptAssembly';
import { PromptModuleEditor } from './PromptModuleEditor';
import './prompt-manager.css';

const categories: Record<string, string> = {
  identity: '身份',
  worldbook: '世界书',
  shared: '共享规则',
  narrative_core: '核心叙事',
  planning: '叙事规划',
  writing: '写作规则',
  stage: '阶段模板',
  creation: '创角补全',
  phone: '手机应用',
  system_flow: '开局系统',
  output: '输出协议',
  variable_group: '变量域',
  memory: '记忆模块',
  compatibility: '兼容模块',
  documentation: '文档',
  example: '示例',
  reference: '参考',
};
/* 列表只做界面分组：manifest 的 category 不变。 */
const groups = [
  { key: 'core', label: '核心设定', categories: ['identity', 'worldbook', 'shared', 'narrative_core'], note: '身份、世界观和每个阶段都会用到的共享规则' },
  { key: 'writing', label: '写作设定', categories: ['writing'], note: '正文怎么写：人称、风格和几项可开关的写法' },
  { key: 'flow', label: '流程与输出', categories: ['planning', 'stage', 'output', 'compatibility', 'creation', 'phone', 'system_flow'], note: '流程提示词、规划、输出格式及按需操作' },
  { key: 'variables', label: '变量规则', categories: ['variable_group'], note: '涉及哪类对象，就带上哪组规则' },
  { key: 'memory', label: '记忆', categories: ['memory'], note: '只在记忆维护任务里使用' },
  { key: 'reference', label: '参考资料', categories: ['documentation', 'example', 'reference'], note: '说明文档和示例，不会发给模型' },
] as const;
type GroupKey = (typeof groups)[number]['key'];
const groupOf = (item: PromptModule) => groups.find((group) => (group.categories as readonly string[]).includes(item.category))!;
const stageNames: Record<string, string> = { story: '正文', entities: '人物与实体', variables: '主角与现场', world: '场外与网络', memory: '记忆' };
const domainNames: Record<string, string> = {
  protagonist: '主角', npc_ordinary: '普通NPC', npc_special: '特殊NPC', items: '重要物品', economy: '经济与资产',
  org_gang: '黑帮势力', org_government: '官方势力', org_civil: '民间组织', org_business: '企业与资本势力',
};
const variableParts = [['init', '初始化'], ['update', '常规更新'], ['offscreen', '场外规则']] as const;
type VariablePart = (typeof variableParts)[number][0];
const switchFields = ['noControl', 'naturalProse', 'actionOptions', 'realWorld'] as const;
type SwitchField = (typeof switchFields)[number];
type PromptSettings = Settings['prompts'];
/* 状态只看 manifest 和当前写作偏好，不依赖「高级」里选的阶段与模式。 */
function moduleState(item: PromptModule, prompts: PromptSettings, presetOwnsWriting: boolean, flags?: Pick<MainWorldview, 'edition' | 'official'>): { kind: 'switch'; field: SwitchField } | { kind: 'always' | 'ondemand' | 'never' | 'current' | 'unused'; label: string } {
  if (item.activation === 'main-worldbook') {
    if (!flags) return { kind: 'ondemand', label: '待读取开关' };
    return activeOfficialIds(flags).some(id => id === item.id) ? { kind:'current', label:'已启用' } : { kind:'unused', label:'已关闭' };
  }
  if (presetOwnsWriting && nativeLiteraryModule(item.id)) return { kind: 'unused', label: '由当前文学预设接管' };
  if (item.toggle) {
    const [field, value] = item.toggle.split(':');
    if ((switchFields as readonly string[]).includes(field)) return { kind: 'switch', field: field as SwitchField };
    if (field === 'minNarrativeChars') return { kind: 'always', label: `${narrativeRange(prompts).min}～${narrativeRange(prompts).max} 字` };
    return String(prompts[field as keyof PromptSettings]) === value ? { kind: 'current', label: '当前' } : { kind: 'unused', label: '未选用' };
  }
  if (item.activation === 'relevant-domain') return { kind: 'ondemand', label: '按需' };
  if (item.activation === 'memory-task') return { kind: 'ondemand', label: '记忆任务' };
  if (item.activation === 'protocol-compatibility') return { kind: 'ondemand', label: '兼容时' };
  if (item.activation === 'creation-action') return { kind: 'ondemand', label: '创角补全' };
  if (item.activation === 'diary-action') return { kind: 'ondemand', label: '独立生成日记' };
  if (item.activation === 'system-template') return { kind: 'ondemand', label: '选用该系统时' };
  if (item.activation === 'system-bound') return { kind: 'ondemand', label: '已绑定存档' };
  if (item.activation === 'system-shop-action') return { kind: 'ondemand', label: '刷新商城' };
  if (item.activation === 'phone-action' && item.templateId) return { kind: 'ondemand', label: '灵偶档手机' };
  if (item.activation === 'phone-action') return { kind: 'ondemand', label: '手动刷新' };
  if (item.activation === 'never') return { kind: 'never', label: '不注入' };
  return { kind: 'always', label: '常驻' };
}
function moduleStages(item: PromptModule) {
  if (item.applicableStages.length) return item.applicableStages.map(value => value === 'theater' ? '小剧场' : stageNames[value]).join(' / ');
  if (item.activation === 'creation-action') return '创角';
  if (item.activation === 'diary-action') return '伴侣日记';
  if (item.activation === 'phone-action') return item.templateId ? '手机应用' : '小黑书';
  if (item.activation === 'system-shop-action') return '系统商城';
  return '不注入';
}
function usage(item: PromptModule) {
  const used = item.applicableStages.map((value) => value === 'theater' ? '小剧场' : stageNames[value]).join('、');
  if (item.toggle && (switchFields as readonly string[]).includes(item.toggle.split(':')[0]))
    return `打开时，每次${used}请求都会带上；关闭后不发送。和「提示词」页的同名开关是同一个设置。`;
  if (item.toggle?.startsWith('perspective') || item.toggle?.startsWith('style'))
    return `只在「提示词」页选中这一项时发送给${used}阶段。`;
  if (item.toggle?.startsWith('difficulty:'))
    return `只在「提示词」页的剧情难度选中这一档时发送给${used}阶段；宽松不发送任何难度规则。`;
  return {
    'adventure-mode': '仅冒险模式的本阶段生效。',
    'pure-love-mode': '仅纯爱模式的本阶段生效。',
    'main-worldbook': '随设置 → 世界书中的独立开关生效。',
    always: `每次${used}请求都会带上。`,
    setting: `随设置开关，发送给${used}阶段。`,
    'relevant-domain': `本回合涉及「${domainNames[item.domain ?? ''] ?? item.domain}」时，才会加进${used}请求。`,
    'phone-moments': '手机朋友圈',
    'phone-moment-actions': '回合有待结算朋友圈操作',
    'history-recording': '回顾往事或场外阶段可能记录当回合结案时加载。',
    'memory-task': '只在记忆维护任务里使用。',
    'protocol-compatibility': '模型协议需要兼容处理时才会带上。',
    'creation-action': '仅点击对应的创角 AI 补全按钮时使用。',
    'diary-action': '仅在纯爱模式独立生成伴侣日记时加载，常规回合不发送。',
    'phone-action': item.templateId ? '仅绑定灵偶的存档，在对应的手机操作中加载。' : '仅点击小黑书刷新时使用。',
    'system-template': '仅在绑定对应系统模板的存档，按模块所属阶段加载。',
    'system-bound': '仅在已绑定系统的存档，按回合模式和当前阶段加载。',
    'system-shop-action': '仅在已绑定系统的存档，玩家点击刷新商品时加载。',
    never: '只是参考资料，不会发送给模型。',
  }[item.activation];
}
function variableModule(domain: string, part: VariablePart, format: 'json' | 'text') {
  const id = `variableGroups.${domain}.${part}`;
  const modules = promptManifest.modules;
  return (format === 'text' && modules.find((item) => item.id === `${id}.text`)) || modules.find((item) => item.id === id);
}

export function PromptInspector({
  settings, presetOwnsWriting = false,
  repository,
  activeSaveId, currentSaveId, currentRevision, savedSettings = settings,
  onOpenPlayerInstructions, onClearLegacyTheater,
  onPromptChange,
  onOrderDirtyChange,
}: {
  settings: Settings;
  presetOwnsWriting?: boolean;
  onOrderDirtyChange?: (value: boolean) => void;
  repository?: SaveRepository;
  activeSaveId?: string;
  currentSaveId?: string;
  currentRevision?: string;
  savedSettings?: Settings;
  onOpenPlayerInstructions?: () => void;
  onClearLegacyTheater?: () => void;
  onPromptChange?: <K extends keyof PromptSettings>(key: K, value: PromptSettings[K]) => void;
}) {
  const {
    overrides, flags, notice, setNotice, page, setPage, advancedOpened, showAdvanced,
    stage, busy, preview, safe, invalidate, copy, order, assembly, advanced, inspection,
  } = usePromptInspector({
    settings, savedSettings, presetOwnsWriting, repository, activeSaveId, currentSaveId, currentRevision, onOrderDirtyChange,
  });
  const { selectionInput, modeDifference, ordered, effective } = order;
  const { shopPreview, selectedShop } = assembly;
  const { mode, domains, saves, saveId } = advanced;
  const [editId, setEditId] = useState<string>();
  const [editingTextDirty, setEditingTextDirty] = useState(false);
  const [schemeOpen, setSchemeOpen] = useState(false);
  const importSchemeFile = useRef<HTMLInputElement>(null);
  const custom = (id: string) => promptOverride(id, overrides)
    ?? (id === 'theater.novel' ? savedSettings.theaterPrompt : undefined);
  const label = (id: string) => editId === id && editingTextDirty ? '尚未保存'
    : custom(id) === undefined ? '官方默认' : '已自定义';
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<GroupKey | 'all'>('all');
  const [variable, setVariable] = useState<{ domain: string; part: VariablePart; format: 'json' | 'text' } | null>(null);
  const [moduleId, setModuleId] = useState('');
  const [editorSource, setEditorSource] = useState<{ id: string; official: string; current: string }>();
  const [source, setSource] = useState('');
  const [sourceModuleId, setSourceModuleId] = useState('');
  const module = promptManifest.modules.find((item) => item.id === moduleId);
  useEffect(() => {
    let disposed = false;
    if (!moduleId) return;
    setSourceModuleId('');
    setSource('正在读取真实资源…');
    readPromptResource(moduleId)
      .then((text) => {
        if (!disposed) {
          setSource(text);
          setSourceModuleId(moduleId);
        }
      })
      .catch((error) => {
        if (!disposed) setSource(safeAiError(error).message);
      });
    return () => {
      disposed = true;
    };
  }, [moduleId]);
  function changePrompt(field: SwitchField, value: boolean) {
    // 在通知父组件之前使当前预览和所有在途组装失效。
    invalidate();
    setNotice('写作偏好已修改，请重新组装预览。');
    onPromptChange?.(field, value);
  }
  async function edit(id: string) {
    try {
      const official = await readPromptResource(id);
      setEditorSource({ id, official, current: custom(id) ?? official });
      setEditId(id);
    } catch (error) { setNotice(safeAiError(error).message); }
  }
  function restore(id?: string) {
    try {
      if ((id === undefined || id === 'theater.novel') && savedSettings.theaterPrompt !== undefined) onClearLegacyTheater?.();
      const next = { ...promptOverrides() };
      if (id === undefined) savePromptOverrides({});
      else { delete next[id]; savePromptOverrides(next); }
      setNotice(id === undefined ? '已恢复全部提示词默认内容。' : '已恢复当前官方默认内容。');
    } catch { setNotice('浏览器未能保存恢复操作。'); }
  }
  async function importScheme(file: File) {
    try {
      const added = parsePromptScheme(JSON.parse(await file.text()));
      savePromptOverrides({ ...promptOverrides(), ...added });
      setNotice('已导入 ' + Object.keys(added).length + ' 项覆盖。');
    } catch { setNotice('未能读取或保存提示词方案。'); }
  }
  const text = query.trim().toLowerCase();
  const matches = (item: PromptModule) =>
    !text || `${item.id} ${item.title} ${item.path}`.toLowerCase().includes(text);
  const visibleGroups = groups
    .filter((entry) => group === 'all' || entry.key === group)
    .map((entry) => ({
      ...entry,
      items: promptManifest.modules.filter((item) => groupOf(item).key === entry.key && matches(item)),
    }))
    .filter((entry) => entry.items.length > 0);
  const count = (key: GroupKey | 'all') =>
    key === 'all'
      ? promptManifest.modules.length
      : promptManifest.modules.filter((item) => groupOf(item).key === key).length;
  function openModule(id: string) {
    setVariable(null);
    setModuleId(id);
    setPage('read');
  }
  function openVariable(domain: string, part: VariablePart, format: 'json' | 'text' = 'text') {
    const target = variableModule(domain, part, format);
    if (!target) return;
    setVariable({ domain, part, format: target.id.endsWith('.text') ? 'text' : 'json' });
    setModuleId(target.id);
    setPage('read');
  }
  function control(item: PromptModule) {
    const state = moduleState(item, settings.prompts, presetOwnsWriting, flags);
    if (state.kind === 'switch') {
      const checked = settings.prompts[state.field];
      return (
        <input
          type="checkbox"
          className="pm-switch"
          checked={checked}
          disabled={!onPromptChange}
          onChange={(event) => changePrompt(state.field, event.target.checked)}
          aria-label={`${checked ? '关闭' : '打开'}提示词 ${item.title}`}
        />
      );
    }
    return <span className={`pm-state ${state.kind}`}>{state.label}</span>;
  }
  const effectiveOn = (item: PromptModule) => {
    const state = moduleState(item, settings.prompts, presetOwnsWriting, flags);
    return state.kind === 'switch' ? settings.prompts[state.field] : state.kind !== 'never' && state.kind !== 'unused';
  };
  const meta = (item: PromptModule) =>
    [
      groupOf(item).label,
      `${item.characters.toLocaleString()} 字`,
      item.applicableStages.map((value) => value === 'theater' ? '小剧场' : stageNames[value]).join(' / '),
    ]
      .filter(Boolean)
      .join(' · ');
  // Reading a module, its digest or a stage preview doesn't change the library.
  const moduleGroups = useMemo(() => (
    <>
        {visibleGroups.map((entry) => (
          <div key={entry.key} className="pm-group">
            <h5 className="pm-group-title">
              {entry.label}
              <small>{entry.items.length}</small>
              <span>{entry.note}</span>
            </h5>
            <ul className="pm-list">
              {entry.key === 'variables'
                ? [...new Set(entry.items.map((item) => item.domain ?? ''))].map((domain) => {
                    const items = entry.items.filter((item) => item.domain === domain);
                    const name = domainNames[domain] ?? domain;
                    return (
                      <li key={domain} className="pm-row pm-domain" data-domain={domain}>
                        <span className="pm-slot">
                          <span className="pm-state ondemand">按需</span>
                        </span>
                        <span className="pm-text">
                          <strong>{name}</strong>
                          <small>
                            {items.length} 段规则 ·{' '}
                            {items.reduce((sum, item) => sum + item.characters, 0).toLocaleString()} 字 · 涉及{name}时才带上
                          </small>
                        </span>
                        <span className="pm-parts">
                          {variableParts.map(([part, label]) => (
                            <button
                              key={part}
                              aria-label={`查看${name}${label}规则`}
                              data-content-status={items.filter(item => item.id.includes('.' + part)).some(item => custom(item.id) !== undefined) ? '已自定义' : '官方默认'}
                              onClick={() => openVariable(domain, part)}
                            >
                              {label}{items.filter(item => item.id.includes('.' + part)).some(item => custom(item.id) !== undefined) ? ' · 已自定义' : ''}
                            </button>
                          ))}
                        </span>
                      </li>
                    );
                  })
                : entry.items.map((item) => (
                    <li
                      key={item.id}
                      data-prompt-id={item.id}
                      className={`pm-row${effectiveOn(item) ? ' on' : ''}${item.activation === 'never' ? ' off' : ''}`}
                    >
                      <span className="pm-slot">{control(item)}</span>
                      <button className="pm-open" onClick={() => openModule(item.id)}>
                        <span className="pm-text">
                          <strong>{item.title}</strong>
                          <small>{editablePrompt(item) && label(item.id) + ' · '}{meta(item)}</small>
                        </span>
                        <span className="pm-view" aria-hidden="true">
                          查看
                        </span>
                      </button>
                    </li>
                  ))}
            </ul>
          </div>
        ))}
        {!visibleGroups.length && <p className="pm-empty">没有匹配的提示词</p>}
    </>
  ), [query, group, settings.prompts, presetOwnsWriting, flags, overrides, savedSettings.theaterPrompt, editId, editingTextDirty, onPromptChange]);
  const editingModule = editorSource && promptManifest.modules.find(item => item.id === editorSource.id);
  const currentState = module ? moduleState(module, settings.prompts, presetOwnsWriting, flags) : undefined;
  const variableFormats = variable
    ? (['json', 'text'] as const).filter((format) => {
        const target = variableModule(variable.domain, variable.part, format);
        return target && (format === 'json' ? !target.id.endsWith('.text') : target.id.endsWith('.text'));
      })
    : [];
  return (
    <div className="prompt-inspector pm">
      {/* 列表 */}
      <section aria-label="模块库" className="pm-page pm-library" hidden={page !== 'list'}>
        <div className="pm-pagebar">
          <p className="pm-sub">提示词模块库</p>
          {currentSaveId && <button type="button" onClick={() => setPage('assembled')}>完整组装</button>}
          <button type="button" aria-expanded={schemeOpen} onClick={() => setSchemeOpen(!schemeOpen)}>提示词方案</button>
          <button className="pm-advanced" onClick={() => showAdvanced()}>
            <span aria-hidden="true">⚙</span>高级
          </button>
        </div>
        {schemeOpen && <section className="pm-scheme" aria-label="提示词方案">
          <DialogHeading title="提示词方案" seal="案" eyebrow="PROMPT PRESETS" level={4}>
            <button type="button" aria-label="关闭提示词方案" onClick={() => setSchemeOpen(false)}>关闭 ×</button>
          </DialogHeading>
          <div className="pm-assembly-tools">
            <button type="button" onClick={() => downloadPromptScheme(savedSettings.theaterPrompt)}>导出全部自定义</button>
            <button type="button" onClick={() => importSchemeFile.current?.click()}>导入方案</button>
            <button type="button" onClick={() => restore()}>全部恢复默认</button>
          </div>
          <input ref={importSchemeFile} type="file" accept=".json,application/json" aria-label="提示词方案文件" hidden
            onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void importScheme(file); }} />
          {Object.keys(overrides).filter(id => !promptManifest.modules.some(item => item.id === id && editablePrompt(item))).map(id =>
            <div className="pm-scheme-unknown" key={id}><span>{id} · 当前版本未使用</span><button type="button" onClick={() => restore(id)}>移除此项</button></div>)}
        </section>}
        {notice && page === 'list' && <p className="notice" role="status">{notice}</p>}
        <div className="pm-bar">
          <div className="pm-groups" role="group" aria-label="提示词分类">
            {(['all', ...groups.map((entry) => entry.key)] as const).map((key) => (
              <button key={key} aria-pressed={group === key} onClick={() => setGroup(key)}>
                {key === 'all' ? '全部' : groups.find((entry) => entry.key === key)!.label}
                <small>{count(key)}</small>
              </button>
            ))}
          </div>
          <label className="pm-search">
            <input
              aria-label="搜索模块"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索名称"
            />
          </label>
        </div>
        {moduleGroups}
      </section>

      {/* 原文 */}
      <section aria-label="模块原文" className="pm-page pm-read" hidden={page !== 'read'}>
        <div className="pm-pagebar">
          <button className="pm-back" onClick={() => setPage('list')}>
            ‹ 返回列表
          </button>
          <button className="pm-advanced" onClick={() => showAdvanced()}>
            <span aria-hidden="true">⚙</span>高级
          </button>
        </div>
        {module ? (
          <>
            <h4 className="pm-title">
              {variable ? `${domainNames[variable.domain] ?? variable.domain} · 变量规则` : module.title}
            </h4>
            <p className="pm-chips">
              <span>{groupOf(module).label}</span>
              <span>{module.characters.toLocaleString()} 字</span>
              <span>{moduleStages(module)}</span>
              <span>{currentState?.kind === 'switch' ? '可开关' : currentState?.label}</span>
            </p>
            {variable && (
              <div className="pm-variants">
                <div className="pm-seg" role="group" aria-label="规则阶段">
                  {variableParts.map(([part, label]) => (
                    <button
                      key={part}
                      aria-pressed={variable.part === part}
                      onClick={() => openVariable(variable.domain, part, variable.format)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {variableFormats.length > 1 && (
                  <div className="pm-seg" role="group" aria-label="变量格式">
                    {variableFormats.map((format) => (
                      <button
                        key={format}
                        aria-pressed={variable.format === format}
                        onClick={() => openVariable(variable.domain, variable.part, format)}
                      >
                        {format === 'json' ? 'JSON 变量' : '文本变量'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <p className="pm-when">
              <b>什么时候用</b>
              <span>{presetOwnsWriting && nativeLiteraryModule(module.id) ? '原生写作要求已停用，当前使用预设控制台中的文学选项。' : usage(module)}</span>
            </p>
            {currentState?.kind === 'switch' && (
              <label className="pm-when pm-toggle">
                <b>开关</b>
                <span>{settings.prompts[currentState.field] ? '已打开' : '已关闭'}</span>
                <input
                  type="checkbox"
                  className="pm-switch"
                  checked={settings.prompts[currentState.field]}
                  disabled={!onPromptChange}
                  onChange={(event) => changePrompt(currentState.field, event.target.checked)}
                  aria-label={`${settings.prompts[currentState.field] ? '关闭' : '打开'}提示词 ${module.title}`}
                />
              </label>
            )}
            {editablePrompt(module) && sourceModuleId === module.id &&
              <div className="pm-assembly-tools">
                <span>{label(module.id)}</span>
                <button type="button" onClick={() => void edit(module.id)}>编辑</button>
                <button type="button" onClick={() => copy(custom(module.id) ?? source)}>复制内容</button>
                <button type="button" disabled={custom(module.id) === undefined} onClick={() => restore(module.id)}>恢复默认</button>
              </div>}
            {notice && page === 'read' && <p role="status">{notice}</p>}
            {sourceModuleId === module.id && custom(module.id) !== undefined && <details open>
              <summary>当前内容</summary><pre tabIndex={0} aria-label="当前模块内容">{safe(custom(module.id))}</pre>
            </details>}
            <details open={custom(module.id) === undefined}>
              <summary>官方原文</summary>
              <pre tabIndex={0} aria-label="模块完整原文">{safe(source)}</pre>
            </details>
            <p className="pm-foot">
              <span>
                {sourceModuleId === module.id
                  ? `约 ${estimateTokens(source).estimatedTokens} Token（估算，非真实消耗）`
                  : '尚未读取'}
              </span>
              <span>原文只读</span>
            </p>
            <details className="pm-tech">
              <summary>技术信息</summary>
              <dl className="module-metadata">
                <dt>ID</dt>
                <dd>{module.id}</dd>
                <dt>名称 / 版本</dt>
                <dd>
                  {module.title} / {module.version}
                </dd>
                <dt>来源文件</dt>
                <dd>prompts/{module.path}</dd>
                <dt>类别 / 角色</dt>
                <dd>
                  {categories[module.category]} / {module.messageRole ?? '无消息角色'}
                </dd>
                <dt>阶段 / 模式</dt>
                <dd>
                  {module.applicableStages.join('、') || (module.activation === 'never' ? '非注入' : moduleStages(module))} /{' '}
                  {module.modes.join('、') || (module.activation === 'diary-action' ? '纯爱模式' : '非注入')}
                </dd>
                <dt>激活条件</dt>
                <dd>{moduleActivation(module, selectionInput).reason}</dd>
                <dt>顺序 / 字符</dt>
                <dd>
                  注册 {module.defaultOrder} · 当前 {effective[module.id] ?? module.defaultOrder} ·
                  原文 {module.characters} 字符
                </dd>
                <dt>原文 Token 估算</dt>
                <dd>
                  {sourceModuleId === module.id
                    ? `≈ ${estimateTokens(source).estimatedTokens}（启发式，非真实消耗）`
                    : '尚未读取'}
                </dd>
                <dt>约束</dt>
                <dd>
                  {module.permanent ? '所属阶段常驻 · 不可关闭' : module.activation}
                  {module.reorderable ? ' · 仅同组重排' : ' · 固定顺序'}
                </dd>
              </dl>
            </details>
          </>
        ) : (
          <p className="pm-empty">选择模块，读取并查看其完整注册原文。</p>
        )}
      </section>

      {page === 'assembled' && <section aria-label="完整组装" className="pm-page pm-current-assembly">
        <div className="pm-pagebar">
          <h4 className="pm-title">完整组装</h4>
          <button type="button" onClick={() => setPage('list')}>模块库</button>
          <button type="button" onClick={assembly.openRecentRequest} disabled={selectedShop && !assembly.hasShopRecord}>最近实际请求</button>
          <button type="button" className="pm-advanced" onClick={() => showAdvanced()}>高级</button>
        </div>
        <div className="pm-seg pm-stage-tabs" role="group" aria-label="当前组装阶段">
          {inspectionStages.map(value => <button type="button" key={value} aria-pressed={!selectedShop && stage === value} onClick={() => assembly.selectStage(value)}>{stages[value]}</button>)}
          {shopPreview && shopPreview.saveId === currentSaveId && <button type="button" aria-pressed={selectedShop} onClick={assembly.selectShop}>商城刷新</button>}
        </div>
        <p className="pm-sub">当前存档 · 本地组装，尚未发送</p>
        {busy ? <p role="status">正在组装当前存档…</p> : selectedShop && shopPreview
          ? shopPreview.result
            ? <PromptAssembly result={shopPreview.result} onEdit={id => void edit(id)} onCopy={copy} />
            : <p role="status">无法读取商城刷新提示词。</p>
          : preview?.ok
          ? <PromptAssembly result={preview} onEdit={id => void edit(id)} onLongTerm={onOpenPlayerInstructions} onCopy={copy} />
          : <p role="status">{preview?.reason ?? (notice || '正在读取当前存档…')}</p>}
        {notice && /复制/u.test(notice) && <p role="status">{notice}</p>}
      </section>}
      {editorSource && <PromptModuleEditor key={editorSource.id}
        title={'编辑提示词 · ' + (editingModule?.title ?? editorSource.id)}
        stages={editingModule && moduleStages(editingModule)}
        current={editorSource.current} official={editorSource.official} onDirty={setEditingTextDirty}
        onClose={() => { setEditorSource(undefined); setEditId(undefined); }}
        onSave={text => savePromptOverrides({ ...promptOverrides(), [editorSource.id]: text })} />}

      {/* 高级：原有的检查、预览、排序与统计，全部保留 */}
      {advancedOpened && <section aria-label="高级" className="pm-page pm-advanced-page" hidden={page !== 'advanced'}>
        <div className="pm-pagebar">
          <button className="pm-back" onClick={() => setPage('list')}>
            ‹ 返回列表
          </button>
          <h4 className="pm-title">高级</h4>
          {currentSaveId && <button type="button" onClick={() => setPage('assembled')}>完整组装</button>}
        </div>
        <p className="muted">
          真实注册资源 · 无网络组装预览 ·
          仅内存请求记录。当前使用本窗口编辑的七项写作偏好；排序独立保存。
        </p>
        <div className="inspector-toolbar">
          <label>
            检查阶段
            <select
              value={stage}
              onChange={(event) => advanced.selectStage(event.target.value as AiStage)}
            >
              {inspectionStages.map((value) => (
                <option value={value} key={value}>
                  {stages[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            回合模式
            <select
              value={mode}
              onChange={(event) => advanced.selectMode(event.target.value as typeof mode)}
            >
              <option value="opening">开局回合</option>
              <option value="regular">普通回合</option>
            </select>
          </label>
          <label>
            预览存档
            <select
              value={saveId}
              onChange={(event) => advanced.selectSave(event.target.value)}
            >
              <option value="">请选择真实存档</option>
              {saves.map((save) => (
                <option value={save.saveId} key={save.saveId}>
                  {safe(save.title)}
                </option>
              ))}
            </select>
          </label>
          <button
            className="pm-primary"
            disabled={!repository || !saveId || busy}
            onClick={() => void advanced.assemble()}
          >
            {busy ? '组装中…' : '生成四阶段组装预览（不联网）'}
          </button>
        </div>
        {!saveId && <p className="notice">没有已选存档，无法组装游戏上下文。模块资源仍可浏览。</p>}
        <div role="status" className="field-hint">
          {notice}
        </div>
        <div className="stage-stat-cards">
          {inspectionStages.map((value) => {
            const result = advanced.previews[value];
            return (
              <section key={value}>
                <strong>{stages[value]}</strong>
                <p>
                  {result?.ok
                    ? `离线预览：${result.statistics.characters} 字符 · 估算 ≈ ${result.statistics.estimatedTokens} Token；主要来源待按需详细分析；窗口未知`
                    : result
                      ? result.reason
                      : '尚未组装；统计未知'}
                </p>
              </section>
            );
          })}
        </div>
        <details className="mode-differences">
          <summary>开局与普通回合的模块差异</summary>
          <section aria-label="回合模式差异">
            <p>
              以下为真实注册作用域对比，共有 {modeDifference.shared.length} 个模块；不代表已执行请求。
            </p>
            <p>仅开局：{modeDifference.openingOnly.map((item) => item.id).join('、') || '无'}</p>
            <p>仅普通：{modeDifference.regularOnly.map((item) => item.id).join('、') || '无'}</p>
            {[...modeDifference.openingOnly, ...modeDifference.regularOnly].map((item) => (
              <button key={item.id} onClick={() => openModule(item.id)}>
                读取 {item.id} 原文
              </button>
            ))}
          </section>
        </details>
        <details>
          <summary>本次预览的相关变量域（不新增写作设置）</summary>
          <div className="domain-choices">
            {[
              ...new Set(
                promptManifest.modules.flatMap((item) => (item.domain ? [item.domain] : [])),
              ),
            ].map((domain) => (
              <label className="toggle" key={domain}>
                <input
                  type="checkbox"
                  checked={domains.includes(domain)}
                  onChange={(event) => advanced.selectDomain(domain, event.target.checked)}
                />
                {domain}
              </label>
            ))}
          </div>
        </details>
        <div className="pm-columns">
          <section aria-label="发送顺序" className="pm-order">
            <h5>发送顺序</h5>
            <p className="muted">
              {preview?.ok
                ? '已按此配置组装预览，尚未发送。'
                : '以下为真实选择器的模块顺序；游戏资料尚未成功组装。'}
            </p>
            <ol className="prompt-order-list">
              {(preview?.ok && !preview.prompt.preset
                ? preview.prompt.modules.flatMap(record => promptManifest.modules.find(item => item.id === record.id) ?? [])
                : ordered).map((item) => {
                const peers = ordered.filter(
                  (entry) => entry.reorderable && entry.orderGroup === item.orderGroup,
                );
                const position = peers.indexOf(item);
                return (
                  <li key={item.id} data-module-id={item.id}>
                    <span>
                      <b>
                        {effective[item.id] ?? item.defaultOrder} · {item.title}
                      </b>
                      <small>
                        {item.id} · {item.messageRole} · {item.orderGroup} ·{' '}
                        {preview?.ok
                          ? (preview.prompt.modules.find((m) => m.id === item.id)?.characters ??
                            item.characters)
                          : item.characters}{' '}
                        字符 · 估算 Token{' '}
                        {preview?.ok
                          ? `≈ ${preview.prompt.modules.find((m) => m.id === item.id)?.estimatedTokens ?? '未知'}`
                          : '待组装'}
                      </small>
                    </span>
                    {item.reorderable ? (
                      <div>
                        <button
                          aria-label={`上移 ${item.id}`}
                          disabled={position <= 0}
                          onClick={() => order.move(item.id, -1)}
                        >
                          ↑
                        </button>
                        <button
                          aria-label={`下移 ${item.id}`}
                          disabled={position >= peers.length - 1}
                          onClick={() => order.move(item.id, 1)}
                        >
                          ↓
                        </button>
                      </div>
                    ) : (
                      <em>固定</em>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="inspector-actions">
              <button onClick={() => order.saveOrder(true)}>恢复默认顺序</button>
              <button className="pm-primary" disabled={!order.dirty} onClick={() => order.saveOrder()}>
                保存提示词排序
              </button>
            </div>
          </section>
          <PromptRequestInspection {...inspection} />
      </div>
      </section>}
    </div>
  );
}
