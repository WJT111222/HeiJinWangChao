import { useRef, useState } from 'react';
import { talentDefinitions } from '../../domain/protagonist/talents';
import { createTalentId, sameCustomTalent, type CustomTalent } from '../../domain/protagonist/customTalent';
import {
  exportTalentJson,
  readTalentFile,
  talentLibrary,
  TalentLibraryError,
} from '../../services/storage/talentLibrary';
import { useDesktopFeedback } from '../Feedback';
import { Dialog } from '../Dialog';
import { TalentDescription } from '../components/TalentProfile';
import { TalentConfirm, type TalentDraft } from './TalentEditor';

function download(item: CustomTalent) {
  const url = URL.createObjectURL(new Blob([exportTalentJson(item)], { type: 'application/json;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `天赋-${item.name.replace(/[^\p{L}\p{N}_ -]/gu, '_')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Props = {
  items: CustomTalent[];
  warning: string;
  initial?: CustomTalent;
  chosen?: CustomTalent;
  onSelect: (item: CustomTalent) => void;
  onEdit: (draft: TalentDraft) => void;
  onClose: () => void;
};
export function TalentLibraryDialog({ items, warning, initial, chosen, onSelect, onEdit, onClose }: Props) {
  const desktop = useDesktopFeedback();
  const [templates, setTemplates] = useState(false);
  const [active, setActive] = useState<string | undefined>(initial?.id);
  const [removing, setRemoving] = useState<CustomTalent>();
  const [conflict, setConflict] = useState<CustomTalent>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const upload = useRef<HTMLInputElement>(null);
  const detail = useRef<HTMLElement>(null);
  const list = templates ? talentDefinitions : items;
  const custom = templates ? undefined : (items.find((item) => item.id === active) ?? items[0]);
  const current = templates ? (talentDefinitions.find((item) => item.id === active) ?? talentDefinitions[0]) : custom;
  function focus(id?: string) {
    setActive(id);
    setNotice(undefined);
    if (detail.current) detail.current.scrollTop = 0;
  }
  async function importing(file: File | CustomTalent) {
    if (busy) return;
    setBusy(true);
    setConflict(undefined);
    let item: CustomTalent | undefined;
    try {
      item = file instanceof File ? await readTalentFile(file) : file;
      const result = await talentLibrary.save(item);
      setTemplates(false);
      focus(item.id);
      setNotice({ text: result === 'unchanged' ? '库中已有相同天赋，已保留原件。' : '天赋已导入，可查看后选用。' });
    } catch (error) {
      if (error instanceof TalentLibraryError && error.code === 'conflict') setConflict(item);
      else
        setNotice({
          error: true,
          text: error instanceof TalentLibraryError ? error.message : '导入失败，请重新选择文件。',
        });
    } finally {
      setBusy(false);
    }
  }
  async function remove(item: CustomTalent) {
    setRemoving(undefined);
    setBusy(true);
    try {
      await talentLibrary.remove(item);
      setNotice({ text: '已从天赋库删除，已有存档和创角选择不受影响。' });
    } catch (error) {
      setNotice({
        error: true,
        text: error instanceof TalentLibraryError ? error.message : '删除失败，请重新打开天赋库。',
      });
    } finally {
      setBusy(false);
    }
  }
  const actions = current && (
    <div className="talent-library-actions">
      {custom ? (
        <>
          <button type="button" disabled={busy} onClick={() => onEdit({ original: custom })}>
            编辑
          </button>
          <button type="button" disabled={busy} onClick={() => onEdit({ template: custom })}>
            复制
          </button>
          <button type="button" disabled={busy} onClick={() => download(custom)}>
            导出 JSON
          </button>
          <button type="button" disabled={busy} className="talent-remove" onClick={() => setRemoving(custom)}>
            删除
          </button>
          <button type="button" className="primary" disabled={busy} onClick={() => onSelect(custom)}>
            {sameCustomTalent(chosen, custom) ? '已选用 · 返回' : '选作开局天赋'}
          </button>
        </>
      ) : (
        <button type="button" className="primary" disabled={busy} onClick={() => onEdit({ template: current })}>
          复制为自定义天赋
        </button>
      )}
    </div>
  );
  return (
    <>
      <Dialog
        footer={actions}
        title="自定义天赋库"
        className="talent-library"
        seal="赋"
        eyebrow="TALENT · 本机收藏"
        mobileVariant="sheet"
        sheetFull
        fitVisualViewport
        tone="paper"
        paperPalette
        closeLabel="关闭天赋库"
        closeDisabled={busy}
        onClose={() => {
          if (!busy) onClose();
        }}
      >
        <div className="talent-tools">
          <div className="talent-view">
            <button
              type="button"
              disabled={busy}
              aria-pressed={!templates}
              onClick={() => {
                setTemplates(false);
                focus(initial?.id);
              }}
            >
              我的天赋 <small>{items.length}</small>
            </button>
            <button
              type="button"
              disabled={busy}
              aria-pressed={templates}
              onClick={() => {
                setTemplates(true);
                focus();
              }}
            >
              官方模板 <small>{talentDefinitions.length}</small>
            </button>
          </div>
          <div>
            <input
              ref={upload}
              type="file"
              accept="application/json,.json"
              hidden
              aria-label="选择天赋文件"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importing(file);
              }}
            />
            <button disabled={busy} type="button" onClick={() => upload.current?.click()}>
              导入 JSON
            </button>
            <button disabled={busy} type="button" className="primary" aria-label="新建天赋" onClick={() => onEdit({})}>
              ＋ 新建天赋
            </button>
          </div>
        </div>
        {warning && (
          <p className="talent-notice" role="alert">
            {warning}
          </p>
        )}
        {notice && (
          <p className="talent-notice" role={notice.error ? 'alert' : 'status'}>
            {notice.text}
          </p>
        )}
        {current ? (
          <div className="talent-collection">
            <nav aria-label={templates ? '天赋模板' : '我的天赋'}>
              {list.map((talent, index) => (
                <button
                  type="button"
                  key={talent.id}
                  aria-pressed={talent.id === current.id}
                  disabled={busy}
                  onClick={() => focus(talent.id)}
                >
                  <small>{String(index + 1).padStart(2, '0')}</small>
                  <span>
                    <b>{talent.name}</b>
                    <small>{talent.coreDomain}</small>
                  </span>
                </button>
              ))}
            </nav>
            <section className="talent-library-detail" aria-label="天赋详情" ref={detail}>
              <header className="talent-heading">
                <span className="talent-seal" aria-hidden="true">
                  赋
                </span>
                <div>
                  <p>{current.coreDomain}</p>
                  <h3>{current.name}</h3>
                </div>
              </header>
              <TalentDescription definition={current} key={current.id} />
            </section>
            {desktop && actions}
          </div>
        ) : (
          <div className="talent-blank">
            <span className="talent-seal" aria-hidden="true">
              赋
            </span>
            <h3>写下你的第一份天赋</h3>
            <p>可以用一句构思开始，也可以复制官方天赋再修改。</p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setTemplates(true);
                focus();
              }}
            >
              挑选官方模板
            </button>
          </div>
        )}
        <p className="talent-library-hint">天赋库保存在本机。修改或删除只影响今后的选择，已建档的角色保留原天赋。</p>
      </Dialog>
      {removing && (
        <TalentConfirm
          title="删除天赋"
          action="确认删除"
          accept={() => void remove(removing)}
          close={() => setRemoving(undefined)}
        >
          确定从本机天赋库删除「{removing.name}」吗？已有角色、当前创角和开局包中的天赋不受影响。
        </TalentConfirm>
      )}
      {conflict && (
        <TalentConfirm
          title="天赋标识冲突"
          action="另存副本"
          close={() => setConflict(undefined)}
          accept={() => void importing({ ...conflict, id: createTalentId() })}
        >
          「{conflict.name}」与库中天赋标识相同、内容不同。另存副本可同时保留两份天赋。
        </TalentConfirm>
      )}
    </>
  );
}
