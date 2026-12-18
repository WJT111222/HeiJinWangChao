import { useState, type ReactNode } from 'react';
import { monetaryField } from '../panels/moneyFields';
import { pointer } from '../../domain/playerVariables';
import type { GameState } from '../../domain/state';
import { partnerCollection, partnerObservation } from './partnerRecords';
import { editableViewPath, partnerChoices, partnerLabel } from './partnerVariables';
import { labels, typeName } from './variableSections';

type Props = {
  path: string[];
  basis: GameState;
  value: unknown;
  editorPath?: string;
  editor: ReactNode;
  choose: (path: string[]) => void;
  recordAction: (path: string[], action: 'append' | 'delete') => void;
  initialOpen?: boolean;
  parent?: unknown;
};

const talentLabels: Record<string, string> = {
  id: '天赋标识', name: '天赋名称', coreDomain: '核心领域', mechanismName: '专属机制名称',
  introduction: '能力介绍', mechanism: '专属机制', longTermImpact: '长期影响', boundary: '能力边界',
};

export function VariableTree({
  path,
  basis,
  value,
  editorPath,
  editor,
  choose,
  recordAction,
  initialOpen = false,
  parent,
}: Props) {
  const [open, setOpen] = useState(initialOpen);
  const [limit, setLimit] = useState(24);
  const id = pointer(path);
  const key = path.at(-1)!;
  const editable = editableViewPath(path, basis, value);
  const collection = partnerCollection(path);
  const entry = partnerCollection(path.slice(0, -1));
  const observation = partnerObservation(path);
  const choices = partnerChoices(path, basis);
  const title = path[0] === 'pureLove' ? partnerLabel(path, basis) : (path[0] === 'protagonist' && path[1] === 'customTalent' && path.length === 3
    ? talentLabels[key] : labels[key]) ?? key;
  const kind = typeName(value);
  const balanceId = path[0] === 'economy' && path[1] === 'balances' && path.length === 4 ? path[2] : undefined;
  const amount = monetaryField(key, value, parent, basis.economy.currencies, balanceId);
  const optionalAddress = path[0] === 'npc' && path.length === 3 && key === 'addressing';
  const pregnancy = key === 'pregnancy' && (path[0] === 'pureLove' || path[0] === 'harem');
  if ((value !== null && typeof value === 'object') || optionalAddress) {
    const fields = value as Record<string, unknown> | undefined;
    const actualKeys = Object.keys(fields ?? {});
    const keys = optionalAddress ? ['playerToNpc', 'npcToPlayer'] : [...actualKeys];
    if (path[0] === 'npc' && path.length === 2 && !actualKeys.includes('addressing'))
      keys.unshift('addressing');
    if (path[0] === 'harem' && path[1] === 'members' && path.length === 3) {
      if (basis.npc[path[2]]?.gender === 'female' && !keys.includes('pregnancy')) keys.unshift('pregnancy');
      else if (basis.npc[path[2]]?.gender !== 'female' && keys.includes('pregnancy')) keys.splice(keys.indexOf('pregnancy'), 1);
    }
    return (
      <li>
        <button
          className="vm-branch"
          aria-expanded={open}
          title={id}
          onClick={() => setOpen(!open)}
        >
          <span aria-hidden="true">{open ? '▾' : '▸'}</span> {title}{' '}
          <small>
            {kind} · {actualKeys.length}
          </small>
        </button>
        {open && (
          <>
            {collection && (
              <button onClick={() => recordAction(path, 'append')}>新增{title}</button>
            )}
            {entry && (
              <button onClick={() => recordAction(path, 'delete')}>
                删除{partnerLabel(path.slice(0, -1), basis)} · {title}
              </button>
            )}
            {observation && (
              <button onClick={() => recordAction(path, 'delete')}>清除{title}</button>
            )}
            {editable && !collection && !entry && (!observation || pregnancy) && (
              <button className="vm-edit-object" onClick={() => choose(path)}>
                编辑 {title} JSON
              </button>
            )}
            {editorPath === id && editor}
            <ul>
              {keys.slice(0, limit).map((name) => (
                <VariableTree
                  key={name}
                  basis={basis}
                  path={[...path, name]}
                  value={fields?.[name]}
                  parent={fields}
                  editorPath={editorPath}
                  editor={editor}
                  choose={choose}
                  recordAction={recordAction}
                  initialOpen={path[0] === 'pureLove' && (name === 'segments' ||
                    (path[1] === 'segments' && name === basis.pureLove?.activeSegmentId))}
                />
              ))}
            </ul>
            {limit < keys.length && (
              <button onClick={() => setLimit(limit + 24)}>显示更多字段</button>
            )}
          </>
        )}
      </li>
    );
  }
  return (
    <li className="vm-leaf">
      <div>
        <strong title={id}>{title}</strong>{' '}
        <small>
          {kind}
          {amount && ' · 金额编辑使用整数最小单位'}
          {!editable && ' · 只读'}
        </small>
      </div>
      {editorPath === id ? (
        editor
      ) : editable ? (
        <button title={id} aria-label={`编辑 ${title}`} onClick={() => choose(path)}>
          {amount ?? (choices && Object.hasOwn(choices, String(value)) ? choices[String(value)]
            : path[0] === 'pureLove' && value === '' ? '尚未设置' : String(value ?? '尚未设置'))} <span aria-hidden="true">✎</span>
        </button>
      ) : (
        <span>{amount ?? choices?.[String(value)] ?? String(value ?? '未设置')}</span>
      )}
    </li>
  );
}
