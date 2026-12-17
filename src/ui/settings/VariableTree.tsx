import { useState, type ReactNode } from 'react';
import { editableVariablePath, pointer } from '../../domain/playerVariables';
import type { GameState } from '../../domain/state';
import { partnerChoices, partnerLabel } from './partnerVariables';
import { labels, typeName } from './variableSections';

type Props = {
  path: string[];
  basis: GameState;
  value: unknown;
  editorPath?: string;
  editor: ReactNode;
  choose: (path: string[]) => void;
  initialOpen?: boolean;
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
  initialOpen = false,
}: Props) {
  const [open, setOpen] = useState(initialOpen);
  const [limit, setLimit] = useState(24);
  const id = pointer(path);
  const key = path.at(-1)!;
  const editable = editableVariablePath(path, basis);
  const choices = partnerChoices(path, basis);
  const title = path[0] === 'pureLove' ? partnerLabel(path, basis) : (path[0] === 'protagonist' && path[1] === 'customTalent' && path.length === 3
    ? talentLabels[key] : labels[key]) ?? key;
  const kind = typeName(value);
  const optionalAddress = path[0] === 'npc' && path.length === 3 && key === 'addressing';
  if ((value !== null && typeof value === 'object') || optionalAddress) {
    const fields = value as Record<string, unknown> | undefined;
    const actualKeys = Object.keys(fields ?? {});
    const keys = optionalAddress ? ['playerToNpc', 'npcToPlayer'] : [...actualKeys];
    if (path[0] === 'npc' && path.length === 2 && !actualKeys.includes('addressing'))
      keys.unshift('addressing');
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
            {editable && (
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
                  editorPath={editorPath}
                  editor={editor}
                  choose={choose}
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
          {!editable && ' · 只读'}
        </small>
      </div>
      {editorPath === id ? (
        editor
      ) : editable ? (
        <button title={id} aria-label={`编辑 ${title}`} onClick={() => choose(path)}>
          {choices && Object.hasOwn(choices, String(value)) ? choices[String(value)]
            : path[0] === 'pureLove' && value === '' ? '尚未设置' : String(value ?? '尚未设置')} <span aria-hidden="true">✎</span>
        </button>
      ) : (
        <span>{String(value ?? '未设置')}</span>
      )}
    </li>
  );
}
