import { LiteraryEntries } from '../LiteraryEntries';
import { SaveRepository } from '../../../services/storage/saveRepository';
import { useEffect, useState, useSyncExternalStore } from 'react';
import isEqual from 'lodash/isEqual';
import { useDesktopFeedback } from '../../Feedback';
import { Dialog } from '../../Dialog';
import { oracleDefinition, oracleId, previousOracleVersion } from '../../../presets/meowssiah/definition';
import { checkOracle, defaults, directionId, menu, oracleEdits } from '../../../presets/meowssiah/config';
import { oracle219Definition, oracle219Id, previousOracle219Version, initialOracle219Version } from '../../../presets/meowssiah219/definition';
import { checkOracle219, defaults as defaults219, menu as menu219, oracle219Edits } from '../../../presets/meowssiah219/config';
import { applyPresetOverrides, type LoadedPreset, type PackageOverride, type PresetDefinition } from '../../../presets/package';
import { readEditorOverride, storeEditorOverride } from '../../../presets/tavern/hostState';
import { resolveStoryPreset } from '../../../presets/library';
import { samplingFields } from '../../../presets/peintureSettings';
import { requestInspections } from '../../../services/ai/inspection';
import { estimateTokens } from '../../../prompts/statistics';
import { OracleSchemes } from './OracleSchemes';
import './oracle.css';

export default function OracleConsole({ close, saveId, definition, showEntries = false }: { showEntries?: boolean; close(): void; saveId?: string; definition: PresetDefinition }) {
  const newer = definition.id === oracle219Id;
  const profile = newer
    ? { definition: oracle219Definition, id: oracle219Id, menu: menu219, defaults: defaults219,
      check: checkOracle219, edits: oracle219Edits }
    : { definition: oracleDefinition, id: oracleId, menu, defaults, check: checkOracle, edits: oracleEdits };
  const desktop = useDesktopFeedback();
  const [leaving, setLeaving] = useState(false);
  const [base, setBase] = useState(() => readEditorOverride(profile.id));
  const [edits, edit] = useState<PackageOverride>(() => base ?? profile.defaults());
  const [pack, setPack] = useState<LoadedPreset>();
  const [message, notify] = useState(''),
    [tab, setTab] = useState(showEntries ? '词条与排序' : '创作菜单');
  const [selected, select] = useState<string>();
  const [noteState, setNoteState] = useState<Awaited<ReturnType<SaveRepository['readOracleNote']>>>();
  const [paperBusy, setPaperBusy] = useState(false);
  const note = noteState?.note;
  useEffect(() => {
    if (!saveId) return;
    let live = true;
    void (async () => {
      const repo = await SaveRepository.open();
      try {
        const value = await repo.readOracleNote(saveId);
        if (live) {
          setNoteState(value);
          write(value.note?.text ?? '');
          setOnce(value.note?.once ?? true);
        }
      } finally {
        repo.close();
      }
    })().catch((error) => {
      if (live) notify(String(error));
    });
    return () => {
      live = false;
    };
  }, [saveId]);
  const [paper, write] = useState(note?.text ?? ''),
    [once, setOnce] = useState(note?.once ?? true);
  const inspections = useSyncExternalStore(requestInspections.subscribe, requestInspections.getSnapshot);
  const recent = inspections.find(
    (i) =>
      i.stage === 'story' &&
      i.scope?.saveId === saveId &&
      JSON.stringify(i.body.tools ?? []).includes('soliumbra_reply'),
  );
  useEffect(() => {
    let live = true;
    resolveStoryPreset({ definition: profile.definition })
      .then((p) => {
        if (live) setPack(p);
      })
      .catch((error) => {
        if (live) notify(String(error));
      });
    return () => {
      live = false;
    };
  }, []);
  function apply(next: PackageOverride) {
    if (!pack) return;
    profile.check(applyPresetOverrides(pack, profile.edits(next)));
    edit(next);
    notify('');
  }
  const effective = pack && applyPresetOverrides(pack, edits);
  const entry = (id: string) => effective?.entries.find((e) => e.identifier === id);
  function setEntry(id: string, value: { enabled?: boolean; content?: string }) {
    const entries = { ...edits.entries };
    const row = profile.menu.find((r) => r.id === id);
    if (row?.kind === 'radio' && value.enabled)
      for (const other of profile.menu.filter((r) => r.group === row.group))
        entries[other.id] = { ...entries[other.id], enabled: false };
    entries[id] = { ...entries[id], ...value };
    apply({ ...edits, entries });
  }
  async function save() {
    try {
      if (!pack) return;
      profile.check(applyPresetOverrides(pack, profile.edits(edits)));
      const store = () => storeEditorOverride(profile.id, base, edits);
      if (navigator.locks) await navigator.locks.request('heijin.story-presets.mode', store);
      else store();
      setBase(edits);
      notify('文学配置已保存');
    } catch (error) {
      notify(String(error));
    }
  }
  async function updatePaper(action: 'save' | 'clear' | 'history') {
    if (!saveId || !noteState || paperBusy) return;
    setPaperBusy(true);
    try {
      const repo = await SaveRepository.open();
      try {
        const value = action === 'history'
          ? await repo.clearOracleHistory(saveId, noteState)
          : action === 'clear' ? await repo.clearOracleNote(saveId, noteState, paper)
          : await repo.writeOracleNote(saveId, noteState, paper, once);
        setNoteState(value);
        if (action !== 'history') {
          write(value.note?.text ?? '');
          setOnce(value.note?.once ?? true);
        }
        notify(action === 'history' ? '纸条历史已清空' : action === 'clear' ? '当前纸条已清除' : '场外小纸条已保存');
      } finally {
        repo.close();
      }
    } catch (error) {
      notify(String(error));
    }
    finally { setPaperBusy(false); }
  }
  function refill(text: string) {
    const combined = paper.trim() ? paper.trimEnd() + '\n' + text : text;
    if (combined.length > 100000) return notify('回填后超过纸条容量，请先缩短当前纸条。');
    write(combined);
  }
  const groups = [...new Set(profile.menu.filter(row => !pack || entry(row.id)).map((row) => row.group))];
  const dirty =
    !isEqual(edits, base ?? profile.defaults()) || paper !== (note?.text ?? '') || once !== (note?.once ?? true);
  const leave = () => (dirty ? setLeaving(true) : close());
  const footer = (
    <div className="oracle-footer">
      <span role="status">{message}</span>
      {leaving ? (
        <>
          <span>放弃尚未保存的更改？</span>
          <button onClick={() => setLeaving(false)}>继续编辑</button>
          <button onClick={close}>放弃更改</button>
        </>
      ) : (
        <>
          <button onClick={leave}>关闭</button>
          <button disabled={!pack} onClick={() => void save()}>
            保存文学配置
          </button>
        </>
      )}
    </div>
  );
  return (
    <Dialog
      paperPalette tone="paper" eyebrow="MEOWSSIAH" title="神域控制台"
      subtitle={`${profile.definition.title} · SoliUmbra`}
      seal="喵"
      className="oracle-console"
      mobileVariant="sheet"
      sheetFull
      onClose={leave}
      footer={footer}
    >
      <nav aria-label="神域分区">
        {['创作菜单', '词条与排序', '场外小纸条', '采样与用量', '我的方案'].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </nav>
      {tab === '词条与排序' && pack && <LiteraryEntries preset={pack} edit={edits} change={apply}
        toggle={(id, enabled) => setEntry(id, { enabled })}/>}
      {tab === '创作菜单' && (
        <>
          {groups.map((g) => (
            <section key={g}>
              <h3>{g}</h3>
              <div className="oracle-options">
                {profile.menu
                  .filter((r) => r.group === g && (!pack || entry(r.id)))
                  .map((r) => (
                    <div key={r.id}>
                      <button
                        aria-pressed={entry(r.id)?.enabled ?? false}
                        onClick={() => setEntry(r.id, { enabled: !entry(r.id)?.enabled })}
                      >
                        {edits.entries[r.id]?.name ?? r.label}
                      </button>
                      <button
                        aria-label={'编辑' + (edits.entries[r.id]?.name ?? r.label)}
                        onClick={() => select(selected === r.id ? undefined : r.id)}
                      >
                        ✎
                      </button>
                      {selected === r.id && (
                        <label>
                          条目原文
                          <textarea
                            value={entry(r.id)?.content ?? ''}
                            onChange={(e) => setEntry(r.id, { content: e.target.value })}
                          />
                        </label>
                      )}
                    </div>
                  ))}
              </div>
            </section>
          ))}
          {entry(directionId) && <label>
            {edits.entries[directionId]?.name ?? '自定义创作要求'}
            <textarea
              disabled={!pack}
              value={entry(directionId)?.content ?? ''}
              onChange={(e) => setEntry(directionId, { content: e.target.value })}
            />
          </label>}
          <button onClick={() => apply(profile.defaults())}>恢复发行默认值</button>
        </>
      )}
      {tab === '场外小纸条' && (
        <section>
          <h3>导演便签</h3>
          <p>场外小纸条及其历史仅保存在本机当前存档中，不包含在游戏备份内。</p>
          <p>生成或续写开始时读取已保存的纸条。之后编辑会用于下次请求；断点已有正文保留原来的文学来源。</p>
          {saveId ? (
            <>
              <label>
                本档下次正文的附加要求
                <textarea
                  maxLength={100000}
                  disabled={!noteState || paperBusy}
                  value={paper}
                  onChange={(e) => write(e.target.value)}
                />
              </label>
              <label>
                <input type="checkbox" disabled={paperBusy} checked={once} onChange={(e) => setOnce(e.target.checked)} />
                候选保存后清空
              </label>
              <button disabled={!noteState || paperBusy} onClick={() => void updatePaper('save')}>保存小纸条</button>
              <button disabled={!noteState || paperBusy || (!paper && !note)} onClick={() => void updatePaper('clear')}>清除当前纸条</button>
              <h4>最近六条</h4>
              {noteState?.history.map((item, index) =>
                <button key={item} aria-label={`回填第${index + 1}条纸条`} title={item}
                  disabled={paperBusy} onClick={() => refill(item)}>{item.slice(0, 36)}</button>)}
              <button disabled={!noteState?.history.length || paperBusy} onClick={() => void updatePaper('history')}>清空纸条历史</button>
            </>
          ) : (
            <p>载入存档后可填写场外小纸条。</p>
          )}
        </section>
      )}
      {tab === '采样与用量' && (
        <section>
          <h3>生成设置</h3>
          <p>普通猫神生成只直连所选渠道一次。请使用允许浏览器从本站直连的 HTTPS 接口。旧断点续写按本次确认的路径发送。</p>
          {samplingFields.map((f) => (
            <label key={f.key}>
              {f.label}
              <input
                type="number"
                step="0.01"
                min={f.min}
                max={f.max}
                value={effective?.sampling[f.key] ?? ''}
                onChange={(e) => {
                  const value = e.target.valueAsNumber;
                  if (Number.isFinite(value) && value >= f.min && value <= f.max)
                    apply({ ...edits, sampling: { ...edits.sampling, [f.key]: value } });
                }}
              />
            </label>
          ))}
          <p>
            已启用文学条目本地估算{' '}
            {
              estimateTokens(
                effective?.entries
                  .filter((e) => e.enabled)
                  .map((e) => e.content)
                  .join('\n') ?? '',
              ).estimatedTokens
            }{' '}
            Token
          </p>
          {recent ? (
            <>
              <p>
                {recent.route.protocol} · {recent.route.model} · 最大输出 {recent.outputTokenLimit ?? '未知'}
              </p>
              <p>
                供应商输入 {recent.statistics.actual.inputTokens ?? '未返回'} · 输出{' '}
                {recent.statistics.actual.outputTokens ?? '未返回'} · 缓存读取{' '}
                {recent.statistics.actual.cacheReadTokens ?? '未返回'}
              </p>
              <ul aria-label="实际出站采样参数">
                {recent.presetSampling?.map((item) => (
                  <li key={item.field}>
                    {samplingFields.find((field) => field.key === item.field)?.label ?? item.field}
                    {' · '}预设 {item.desired}
                    {' · '}
                    {'sent' in item
                      ? '已发送 ' + item.sent
                      : {
                          known_capability: '模型不支持',
                          remembered_rejection: '该渠道此前拒绝此参数',
                          channel_setting: '渠道设置已关闭',
                        }[item.omission]}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>暂无本档实发请求记录。</p>
          )}
        </section>
      )}
      {tab === '我的方案' && <OracleSchemes edits={edits} apply={apply} definition={profile.definition} parse={profile.edits}
        previousVersion={newer ? [previousOracle219Version, initialOracle219Version] : previousOracleVersion} />}
      <details className="oracle-credits">
        <summary>SoliUmbra · 来源及许可</summary>
        <p>
          {newer ? '2.1.9-3。原件与适配处理器分别提供。下载六份 .mjs 源码，' : '3.0-Preview-01 · 301。下载四份 .mjs 源码，'}使用 Node 24 执行 <code>node build.mjs --standalone</code>{' '}
          可重建本版隔离处理器。
        </p>
        {['AUTHOR.txt', 'SOURCES.json', 'COPYING', 'frame.mjs', 'pipeline.mjs', 'worker.mjs', ...(newer ? ['originalOutput.mjs', 'originalRequest.mjs'] : []), 'build.mjs'].map(
          (name) => (
            <a key={name} href={'/literature/' + (newer ? 'meowssiah-219' : 'meowssiah') + '/source/' + name} download={name}>
              {name}
            </a>
          ),
        )}
        {newer && <a href="/literature/meowssiah-219/source/Meowssiah-2.1.9-3.json" download="Meowssiah-2.1.9-3.json">Meowssiah-2.1.9-3.json</a>}
        {newer && <a href="/literature/meowssiah-219/source/SOURCES.json" download="SOURCES-2.1.9-3.json">SOURCES-2.1.9-3.json</a>}
      </details>
      {desktop && footer}
    </Dialog>
  );
}
