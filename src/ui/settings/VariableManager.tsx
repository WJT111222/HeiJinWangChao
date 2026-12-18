import { useEffect, useMemo, useState } from 'react';
import { companionProfiles } from '../../services/local/companionProfile';
import type { CompanionProfile } from '../../services/local/companionProfile';
import type { KnownChild } from '../../domain/pureLove/playerEdits';
import type { GameState } from '../../domain/state';
import {
  atPath,
  changesBetween,
  editableVariablePath,
  editAtPath,
  parsePointer,
  pointer,
  relatedVariableHistory,
  preparePlayerVariableSave,
} from '../../domain/playerVariables';
import type { SaveRepository, VariableSnapshot } from '../../services/storage/saveRepository';
import './variable-manager.css';

import { blankRecord, PartnerRecordEditor } from './PartnerRecordEditor';
import { appendPartnerRecord, partnerCollection, partnerObservation } from './partnerRecords';
import { editableViewPath, partnerChoices, partnerDate, partnerLabel, partnerVariables, stagePartnerVariables, variableDiffView } from './partnerVariables';
import { VariableTree } from './VariableTree';
import {
  json,
  privatePartnerRecord,
  registeredPaths,
  revisePath,
  rootsFor,
  sections,
  type Operation,
} from './variableSections';

const modes = ['结构树', '分区 JSON', '路径修订', '变量登记表'] as const;
type Mode = (typeof modes)[number];
type Editor = {
  path: string;
  value: string;
  initial: string;
  format: 'string' | 'number' | 'boolean' | 'json' | 'record';
};
type Props = {
  repository: SaveRepository;
  saveId: string;
  onSaved: (result: VariableSnapshot) => void;
  onDirtyChange: (dirty: boolean) => void;
  companion?: CompanionProfile;
  instance?: string;
};
export function VariableManager({
  repository,
  saveId,
  onSaved,
  onDirtyChange,
  companion,
  instance,
}: Props) {
  const [base, setBase] = useState<VariableSnapshot>();
  const [working, setWorking] = useState<GameState>();
  const [known, setKnown] = useState<KnownChild>();
  const [section, setSection] = useState('主角');
  const [mode, setMode] = useState<Mode>('结构树');
  const [editor, setEditor] = useState<Editor>();
  const [operation, setOperation] = useState<Operation>('set');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(40);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    repository
      .loadVariableSnapshot(saveId)
      .then((s) => {
        if (!active) return;
        if (s.instance !== instance) {
          setMessage('此存档已被替换，请重新进入游戏后查看。');
          return;
        }
        setKnown(undefined);
        setBase(s);
        setWorking(s.state);
        setMode('结构树');
        setEditor(undefined);
      })
      .catch(() => {
        if (active) setMessage('读取存档失败。请检查存档后重新读取。');
      });
    return () => {
      active = false;
    };
  }, [repository, saveId, reload, instance]);
  const partner = useMemo(() => working && base && partnerVariables(working, base.state), [working, base]);
  function read(path: string[]) {
    return path[0] === 'pureLove' ? atPath({ pureLove: partner }, path) : atPath(working, path);
  }
  const baseline = useMemo(() => base && partnerVariables(base.state), [base]);
  // Comparing raw arrays could expose the entire hidden family when one public link is removed.
  const changes = useMemo(
    () => (base && working
      ? changesBetween(variableDiffView(base.state, baseline), variableDiffView(working, partner)) : []),
    [base, working, baseline, partner],
  );
  const changeCount = changes.length + Number(!!known);
  const preview = useMemo(() => {
    if (!base || !working || !changeCount) return undefined;
    try {
      const { state: next, keepStoryOrigin } = preparePlayerVariableSave(base.state, working, base.draft, known);
      return { keepStoryOrigin, effects: changesBetween({ ...working, pureLove: undefined }, { ...next, pureLove: undefined }), history: relatedVariableHistory(base.state, next) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : '无法计算修改影响。' };
    }
  }, [base, working, changeCount, known]);
  const typing = Boolean(editor && editor.value !== editor.initial);
  const dirty = changeCount > 0 || typing;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  const registry = useMemo(
    () => (working && mode === '变量登记表' ? registeredPaths(working, query, limit, section === '伴侣' ? partner : undefined) : []),
    [working, mode, query, limit, section, partner],
  );
  function canNavigate() {
    if (!typing) return true;
    setMessage('请先加入或取消正在编辑的值。');
    return false;
  }
  function startEditor(path: string, initial: string, format: Editor['format'] = 'json') {
    setEditor({ path, initial, value: initial, format });
    setMessage('');
  }
  function choose(path: string[]) {
    if (!canNavigate()) return;
    const value = read(path);
    const optionalDirection = path[0] === 'npc' && path.length === 4 && path[2] === 'addressing';
    const kind = optionalDirection || partnerDate(path) ? 'string' : typeof value;
    const format = kind === 'string' || kind === 'number' || kind === 'boolean' ? kind : 'json';
    startEditor(
      pointer(path),
      format === 'json' ? json(value) || '{}' : String(value ?? ''),
      format,
    );
  }
  function navigate(nextSection: string, nextMode: Mode, path?: string) {
    if (!working || !base || !canNavigate()) return;
    setSection(nextSection);
    setMode(nextMode);
    setOperation('set');
    setMessage('');
    const roots = rootsFor(working, nextSection, base.state);
    if (nextMode === '分区 JSON') {
      const sectionValue = Object.fromEntries(roots.map((key) => [key, read([key])]));
      startEditor('', json(sectionValue));
    } else if (nextMode === '路径修订') {
      const target = path ?? pointer(roots.slice(0, 1));
      startEditor(target, target ? json(read(parsePointer(target))) : '');
    } else setEditor(undefined);
  }
  function recordAction(path: string[], action: 'append' | 'delete') {
    if (!working || !base || !canNavigate()) return;
    if (action === 'append') {
      startEditor(pointer(path), JSON.stringify(blankRecord(path, base.state)), 'record');
      return;
    }
    if (partnerObservation(path) && !atPath(working, path)) {
      setMessage('当前没有可清除的记录。');
      return;
    }
    const changed = revisePath({ pureLove: partner }, pointer(path), 'delete', undefined);
    setWorking(stagePartnerVariables(working, base.state, partner, changed.pureLove));
    setEditor(undefined);
    setMessage((partnerObservation(path) ? '清除' : '删除') + '已加入待保存修改。');
  }
  function stage() {
    if (!working || !editor || !base) return;
    try {
      let value: unknown;
      if (editor.format === 'string') value = editor.value;
      else if (mode !== '路径修订' || operation !== 'delete') {
        try {
          value = JSON.parse(editor.value);
        } catch {
          throw new Error('JSON 格式无效。请检查输入后再加入修改。');
        }
      }
      let next = working;
      if (mode === '分区 JSON') {
        const roots = rootsFor(working, section, base.state);
        if (!value || typeof value !== 'object' || Array.isArray(value)
          || Object.keys(value).some(key => !roots.includes(key)))
          throw new Error('只能修改当前分区的字段。');
        next = { ...working };
        const sectionValue = value as Record<string, unknown>;
        if (section === '伴侣') next = stagePartnerVariables(working, base.state, partner, sectionValue.pureLove);
        else for (const root of roots) {
          if (Object.hasOwn(sectionValue, root))
            (next as Record<string, unknown>)[root] = sectionValue[root];
          else delete (next as Record<string, unknown>)[root];
        }
      } else {
        const path = parsePointer(editor.path);
        if (!editableViewPath(path, base.state, read(path))) throw new Error('此路径由专用事务维护，仅供查看。');
        if (path[0] === 'pureLove') {
          const op = editor.format === 'record' ? 'push' : mode === '路径修订' ? operation : 'set';
          const changed = op === 'push' && partnerCollection(path)
            ? editAtPath({ pureLove: partner }, editor.path, appendPartnerRecord(read(path), value))
            : revisePath({ pureLove: partner }, editor.path, op, partnerDate(path) && value === '' ? null : value);
          next = stagePartnerVariables(working, base.state, partner, changed.pureLove);
        } else if (
          mode === '结构树' &&
          path.length === 4 &&
          path[0] === 'npc' &&
          path[2] === 'addressing' &&
          atPath(working, path.slice(0, 3)) === undefined
        )
          next = editAtPath(working, pointer(path.slice(0, 3)), { [path[3]]: value });
        else
          next = revisePath(working, editor.path, mode === '路径修订' ? operation : 'set', value);
      }
      setWorking(next);
      setEditor(undefined);
      setMode('结构树');
      setMessage('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '路径或数值无效。');
    }
  }
  async function save() {
    if (!working || !base || saving || typing) return;
    setSaving(true);
    try {
      if (preview?.error) throw new Error(preview.error);
      const result = await repository.savePlayerVariables(base, working, known);
      setKnown(undefined);
      setBase(result);
      setWorking(result.state);
      setMode('结构树');
      setEditor(undefined);
      setMessage('已保存。下一次生成将读取当前变量。');
      onSaved(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败。修改仍保留在此页。');
    } finally {
      setSaving(false);
    }
  }
  const readAgain = (
    <button
      disabled={dirty || saving}
      onClick={() => {
        setMessage('');
        setReload((i) => i + 1);
      }}
    >
      重新读取
    </button>
  );
  if (!base || !working)
    return (
      <div>
        <p role="status">{message || '正在读取当前存档…'}</p>
        {readAgain}
      </div>
    );
  const roots = rootsFor(working, section, base.state);
  const choices = editor && mode === '结构树' ? partnerChoices(parsePointer(editor.path), base.state) : undefined;
  const readOnlySection = mode === '分区 JSON' && section !== '伴侣' && !roots.some((key) => editableVariablePath([key], base.state));
  const changeText = (value: string) => {
    if (!editor) return;
    if (editor.format === 'record') setMessage('');
    setEditor({ ...editor, value });
  };
  const editForm = editor && (
    <div className="variable-editor">
      {mode === '路径修订' ? (
        <>
          <label>
            变量路径
            <input
              disabled={typing}
              value={editor.path}
              onChange={(e) =>
                setEditor({ ...editor, path: e.target.value, value: '', initial: '' })
              }
            />
          </label>
          <label>
            修订操作
            <select
              disabled={typing}
              value={operation}
              onChange={(e) => {
                const op = e.target.value as Operation;
                setOperation(op);
                setEditor({ ...editor, value: '', initial: '' });
              }}
            >
              <option value="set">设置值</option>
              <option value="add">数值增减</option>
              <option value="push">{section === '伴侣' ? '追加记录或数组元素' : '追加数组元素'}</option>
              <option value="delete">删除字段或元素</option>
            </select>
          </label>
          <button
            disabled={typing || operation !== 'set'}
            onClick={() => {
              try {
                const path = parsePointer(editor.path);
                if (working.pureLove && privatePartnerRecord(working, path[0]) && (path[0] !== 'pureLove' || read(path) === undefined)) {
                  setMessage(path[0] === 'pureLove'
                    ? '请在伴侣分区选择可修正的业务字段。'
                    : '已执行命令可能包含未公开的亲子记录，无法直接查阅。');
                  return;
                }
                startEditor(editor.path, json(read(path)));
              } catch {
                setMessage('变量路径无效。');
              }
            }}
          >
            读取路径当前值
          </button>
        </>
      ) : (
        mode === '结构树' && editor.format !== 'record' && <code>{editor.path}</code>
      )}
      {editor.format === 'record' ? (
        <PartnerRecordEditor path={parsePointer(editor.path)} basis={base.state} value={editor.value} change={changeText} />
      ) : (mode !== '路径修订' || operation !== 'delete') && (
        <label>
          {mode === '分区 JSON'
            ? '原始分区 JSON'
            : editor.format === 'json'
              ? '变量值（JSON）'
              : '变量值'}
          {choices ? (
            <select value={editor.value} onChange={(e) => changeText(e.target.value)}>
              {Object.entries(choices).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          ) : editor.format === 'boolean' ? (
            <select value={editor.value} onChange={(e) => changeText(e.target.value)}>
              <option>true</option>
              <option>false</option>
            </select>
          ) : editor.format === 'number' ? (
            <input
              type="number"
              step="any"
              value={editor.value}
              onChange={(e) => changeText(e.target.value)}
            />
          ) : (
            <textarea
              readOnly={readOnlySection}
              rows={mode === '分区 JSON' ? 12 : editor.format === 'json' ? 5 : 2}
              value={editor.value}
              onChange={(e) => changeText(e.target.value)}
            />
          )}
        </label>
      )}
      {editor.path.endsWith('/addressing') && (
        <small>
          playerToNpc 是主角称呼此人，npcToPlayer 是此人称呼主角。省略某个键可取消该方向的固定称呼。
        </small>
      )}
      {readOnlySection && <small>这个分区由专用事务维护，仅供查阅。</small>}
      {message && <p role="status">{message}</p>}
      <div className="vm-actions">
        <button disabled={readOnlySection} onClick={stage}>
          加入待保存修改
        </button>
        <button
          onClick={() => {
            setEditor(undefined);
            setMode('结构树');
            setMessage('');
          }}
        >
          取消编辑
        </button>
      </div>
    </div>
  );
  return (
    <section className="variable-manager">
      <header className="vm-header">
        <strong>{base.state.title}</strong>
        <span>第 {base.state.turnNumber} 回合</span>
      </header>
      <fieldset disabled={saving} className="vm-workspace">
        <nav className="vm-domains" aria-label="变量分区">
          {sections.filter(name => name !== (base.state.pureLove ? '后宫' : '伴侣')).map((name) => (
            <button key={name} aria-pressed={section === name} onClick={() => navigate(name, mode)}>
              {name}
            </button>
          ))}
        </nav>
        <div className="vm-content">
          <h4>{section}</h4>
          <div className="vm-modes" role="group" aria-label="编辑方式">
            {modes.map((name) => (
              <button
                key={name}
                aria-pressed={mode === name}
                onClick={() => navigate(section, name)}
              >
                {name}
              </button>
            ))}
          </div>
          {['经济', '物品', '组织'].includes(section) && <p className="muted">
            金额按币种显示。编辑时填写该币种的整数最小单位，例如港币 1.25 元填 125，日元 125 円填 125。
          </p>}
          {section === '伴侣' && <p className="muted">
            {Object.keys(partner?.segments ?? {}).length
              ? '改为尚未确立会撤销本段的正式身份变更，保留共同记录和日记。误指定了别人？先将现役改为尚未确立，再在伴侣档案更换对象。已有后续段落时，旧记录仍保留在历史中。时间可留空或填写带时区的游戏时间，如 2026-11-08T09:00:00+08:00。'
              : '尚无伴侣档案。可以先在世界资料中指定联系人。'}
          </p>}
          {section === '伴侣' && mode === '分区 JSON' && <p className="muted">
            共同记录按序号列出，删除时保留其他条目的原序号。新增可另用新键，或在结构树按名称选择人物、填写内容。
          </p>}
          {mode === '结构树' && (
            <ul className="variable-tree" data-partner={section === '伴侣' || undefined}>
              {roots.map((key) => (
                <VariableTree
                  key={key}
                  path={[key]}
                  basis={base.state}
                  value={read([key])}
                  initialOpen={key === 'protagonist' || key === 'npc' || key === 'pureLove'}
                  editor={editForm}
                  editorPath={editor?.path}
                  choose={choose}
                  recordAction={recordAction}
                />
              ))}
            </ul>
          )}
          {(mode === '分区 JSON' || mode === '路径修订') && editForm}
          {mode === '变量登记表' && (
            <div className="vm-registry">
              <label>
                检索全档路径
                <input
                  type="search"
                  placeholder="/npc/"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(40);
                  }}
                />
              </label>
              <ul>
                {registry.slice(0, limit).map((row) => {
                  const path = pointer(row.path);
                  return (
                    <li key={path}>
                      <code>{path}</code>
                      <small>{row.type}</small>
                      {editableViewPath(row.path, base.state, read(row.path)) ? (
                        <button
                          aria-label={`修订 ${path}`}
                          onClick={() =>
                            navigate(
                              sections.find((name) =>
                                rootsFor(working, name, base.state).includes(row.path[0]),
                              )!,
                              '路径修订',
                              path,
                            )
                          }
                        >
                          修订
                        </button>
                      ) : (
                        <small>只读</small>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!registry.length && <p>没有匹配的变量路径。</p>}
              {registry.length > limit && (
                <button onClick={() => setLimit(limit + 40)}>显示更多路径</button>
              )}
            </div>
          )}
          {section === '伴侣' && mode === '结构树' && !editor && partner && Object.keys(partner.segments).length > 0 && (
            <KnownChildEditor basis={base.state} segments={Object.keys(partner.segments)} stage={setKnown} />
          )}
          {section === '人物' && companionProfiles(working, companion).map(profile => (
            <details key={profile.npcId}>
              <summary>初始同伴创角资料（只读） · {profile.name}</summary>
              <pre>{json({ name: profile.name, ...profile.profile })}</pre>
            </details>
          ))}
        </div>
      </fieldset>
      {changeCount > 0 && (
        <section aria-label="修改差异" className="vm-diff">
          <h4>待保存修改 · {changeCount}</h4>
          {known && <p>确认已知子女 · {known.segmentId && partnerLabel(['pureLove', 'segments', known.segmentId], base.state)}
            {' · '}{base.state.npc[known.childNpcId]?.name}
            <button disabled={saving} onClick={() => setKnown(undefined)}>取消确认</button></p>}
          {changes.map((c) => (
            <div key={pointer(c.path)}>
              <code>{pointer(c.path)}</code>
              <pre>
                {json(c.before) || '未设置'} → {json(c.after) || '移除'}
              </pre>
            </div>
          ))}
          {preview?.effects && preview.effects.length > 0 && (
            <section aria-label="关联影响预览">
              <h4>关联影响预览 · {preview.effects.length}</h4>
              {preview.effects.map(({ path, before, after }) => (
                <div key={pointer(path)}>
                  <code>{pointer(path)}</code>
                  <pre>{json(before) || '未设置'} → {json(after) || '移除'}</pre>
                </div>
              ))}
            </section>
          )}
          {preview?.history && preview.history.length > 0 && (
            <details>
              <summary>关联历史与记忆 · {preview.history.length}</summary>
              <p>这些记录引用同一来源，可以分别查看并修订内容。</p>
              <ul>{preview.history.map(path => <li key={path}><code>{path}</code></li>)}</ul>
            </details>
          )}
          {preview?.error && (
            <section aria-label="保存冲突预览">
              <h4>保存冲突预览</h4>
              <div role="status">
                {[...new Set(preview.error.split('\n'))].map(reason => <p key={reason}>{reason}</p>)}
              </div>
            </section>
          )}
          <p>
            {preview?.keepStoryOrigin ? '保存后保留本轮行动与正文，复核关联候选。' : '保存后保留本轮行动，清除基于旧变量的未结算正文和候选。'}
            撤回或恢复历史节点时，将读取该时点的变量。
          </p>
        </section>
      )}
      {!editor && <p role="status">{message}</p>}
      <footer className="vm-actions">
        <button
          className="primary"
          disabled={!changeCount || typing || saving || Boolean(preview?.error)}
          onClick={() => void save()}
        >
          保存变量修改
        </button>
        <button
          disabled={saving || (!dirty && !editor)}
          onClick={() => {
            setKnown(undefined);
            setWorking(base.state);
            setEditor(undefined);
            setMode('结构树');
            setMessage('');
          }}
        >
          放弃修改
        </button>
        {readAgain}
      </footer>
    </section>
  );
}

function KnownChildEditor({ basis, segments, stage }: {
  basis: GameState; segments: string[]; stage: (value: KnownChild) => void;
}) {
  const [open, setOpen] = useState(false);
  const [segmentId, setSegment] = useState('');
  const [childNpcId, setChild] = useState('');
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>修正为已知子女</summary>
    {open && <div className="variable-editor">
      <small>仅确认已有亲子关系。人物列表不会标出未公开的子女。</small>
      <label>关系段落
        <select value={segmentId} onChange={e => setSegment(e.target.value)}>
          <option value="">选择伴侣与段落</option>
          {segments.map(id => <option key={id} value={id}>
            {partnerLabel(['pureLove', 'segments', id], basis)}
          </option>)}
        </select>
      </label>
      <label>子女人物
        <select value={childNpcId} onChange={e => setChild(e.target.value)}>
          <option value="">从人物中选择</option>
          {Object.values(basis.npc).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </label>
      <button disabled={!segmentId || !childNpcId} onClick={() => stage({ segmentId, childNpcId })}>加入待保存修改</button>
    </div>}
  </details>;
}
