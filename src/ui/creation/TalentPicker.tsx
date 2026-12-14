import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { talentDefinitions, type TalentDefinition, type TalentId } from '../../domain/protagonist/talents';
import { sameCustomTalent, type CustomTalent } from '../../domain/protagonist/customTalent';
import { talentLibrary } from '../../services/storage/talentLibrary';
import { TalentDescription } from '../components/TalentProfile';
import { TalentLibraryDialog } from './TalentLibraryDialog';
import { TalentEditor, type TalentDraft } from './TalentEditor';
import type { Creation } from './model';
import './custom-talents.css';

function useTalentShelf() {
  const [items, setItems] = useState<CustomTalent[]>();
  const [warning, setWarning] = useState('');
  useEffect(() => {
    let ticket = 0;
    async function refresh() {
      const request = ++ticket;
      let invalid = 0;
      try {
        const items = await talentLibrary.list((count) => {
          invalid = count;
        });
        if (request !== ticket) return;
        setItems(items);
        setWarning(invalid ? `有 ${invalid} 份天赋暂时无法读取，已保留原始数据。` : '');
      } catch {
        if (request === ticket) setWarning('暂时无法读取本机天赋库，请检查浏览器存储权限。');
      }
    }
    void refresh();
    const unsubscribe = talentLibrary.subscribe(refresh);
    return () => {
      ticket++;
      unsubscribe();
    };
  }, []);
  function remember(saved: CustomTalent) {
    setItems((previous) => [...(previous ?? []).filter((item) => item.id !== saved.id), saved]);
  }
  return { items: items ?? [], loaded: !!items, remember, warning };
}

type Props = {
  value?: TalentId;
  form?: Creation;
  timeoutSeconds?: number;
  onChange: (choice?: TalentId | CustomTalent) => void;
};

export function TalentPicker({ value, form, timeoutSeconds, onChange }: Props) {
  const hint = useId();
  const none = useRef<HTMLInputElement>(null);
  const { items, loaded, remember, warning } = useTalentShelf();
  const [library, setLibrary] = useState(false);
  const [editor, setEditor] = useState<TalentDraft>();
  const [recent, setRecent] = useState<CustomTalent>();
  const chosen = form?.customTalent;
  // 选中的创角快照优先。浏览、保存其他版本都不能暗中替换它。
  const featured = chosen ?? items.find((item) => item.id === recent?.id) ?? items[0];
  const empty = !chosen && !value;
  const host = (library || editor) && document.querySelector('.app-shell');

  function card(definition: TalentDefinition | CustomTalent, officialIndex?: number) {
    const custom = officialIndex === undefined;
    const checked = custom ? !!chosen : value === definition.id;
    return (
      <article
        className={`talent-card${checked ? ' selected' : ''}`}
        data-custom-talent={custom ? '' : undefined}
        key={definition.id}
      >
        <label className="talent-choice">
          <input
            type="radio"
            name="opening-talent"
            aria-label={custom ? `自定义天赋 · ${definition.name}` : definition.name}
            checked={checked}
            onChange={() => onChange(custom ? featured : talentDefinitions[officialIndex].id)}
          />
          <span>
            <b>{definition.name}</b>
            <small>{definition.coreDomain}</small>
            <em>{definition.mechanismName}</em>
          </span>
          <span className="talent-index" aria-hidden="true">
            {custom ? '自定义' : `0${officialIndex + 1}`}
          </span>
        </label>
        <TalentDescription definition={definition} />
        {checked && (
          <button
            className="talent-clear"
            type="button"
            aria-label={`取消选择${definition.name}`}
            onClick={() => {
              onChange();
              none.current?.focus();
            }}
          >
            取消选择
          </button>
        )}
      </article>
    );
  }
  return (
    <fieldset className="talent-picker" aria-describedby={hint}>
      <legend>开局天赋（可选）</legend>
      <p id={hint} className="talent-hint">
        最多选择一种，也可以完全不选。不限制职业或城市；正式建档后不可更换。
      </p>
      <div className="talent-options">
        <label className={`talent-none${empty ? ' selected' : ''}`}>
          <input ref={none} type="radio" name="opening-talent" checked={empty} onChange={() => onChange()} />
          <span>
            不选择天赋<small>保留空白，由自己的行动书写人生。</small>
          </span>
        </label>
        <div className="talent-entry">
          <button type="button" aria-label="自定义天赋库" onClick={() => setLibrary(true)}>
            <span className="talent-seal" aria-hidden="true">
              赋
            </span>
            <span>
              自定义天赋库
              <small>{items.length ? `本机 ${items.length} 份 · 查看与管理` : '官方模板 · 导入与管理'}</small>
            </span>
          </button>
          <button type="button" aria-label="新建天赋" onClick={() => setEditor({})}>
            <span aria-hidden="true">＋ </span>新建天赋
          </button>
        </div>
      </div>
      {warning && <p role="alert">{warning}</p>}
      {loaded &&
        chosen &&
        !sameCustomTalent(
          chosen,
          items.find((item) => item.id === chosen.id)
        ) &&
        !warning && <p className="talent-hint">本次创角保留了选择时的版本。若要换用新版本，请从天赋库重新选择。</p>}
      <div className="talent-grid">
        {featured && card(featured)}
        {talentDefinitions.map(card)}
      </div>
      {host &&
        form &&
        createPortal(
          <>
            {library && !editor && (
              <TalentLibraryDialog
                items={items}
                warning={warning}
                initial={recent ?? chosen}
                chosen={chosen}
                onEdit={setEditor}
                onSelect={(item) => {
                  onChange(item);
                  setRecent(item);
                  setLibrary(false);
                }}
                onClose={() => setLibrary(false)}
              />
            )}
            {editor && (
              <TalentEditor
                draft={editor}
                form={form}
                timeoutSeconds={timeoutSeconds}
                onClose={() => setEditor(undefined)}
                onSaved={(item) => {
                  remember(item);
                  setRecent(item);
                  setEditor(undefined);
                  setLibrary(true);
                }}
              />
            )}
          </>,
          host
        )}
    </fieldset>
  );
}
