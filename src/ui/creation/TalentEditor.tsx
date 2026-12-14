import { useRef, useState } from 'react';
import {
  createTalentId,
  talentFieldLimits,
  type CustomTalent,
  type CustomTalentFields,
} from '../../domain/protagonist/customTalent';
import { talentLibrary, TalentLibraryError } from '../../services/storage/talentLibrary';
import { Dialog } from '../Dialog';
import { useDesktopFeedback } from '../Feedback';
import { TalentDescription } from '../components/TalentProfile';
import { talentIdeaLimit, useTalentCompletion } from './useCreationCompletion';
import type { Creation } from './model';

export type TalentDraft = { original?: CustomTalent; template?: CustomTalentFields };
const labels = {
  name: '天赋名称',
  coreDomain: '核心领域',
  introduction: '能力介绍',
  mechanismName: '专属机制名称',
  mechanism: '专属机制',
  longTermImpact: '长期影响',
  boundary: '能力边界',
};
const hints = {
  name: '给天赋起一个名字',
  coreDomain: '例如，谈判与信息分析',
  introduction: '在什么情境下，你能看见别人忽略的机会？',
  mechanismName: '为这种能力命名',
  mechanism: '描述发挥作用的条件、过程与结果。',
  longTermImpact: '它会逐渐改变哪些人和事？',
  boundary: '哪些条件、代价或盲区会限制它？',
};
const keys = Object.keys(labels) as (keyof CustomTalentFields)[];
function fieldsOf(source?: CustomTalentFields) {
  return Object.fromEntries(keys.map((key) => [key, source?.[key] ?? ''])) as CustomTalentFields;
}

export function TalentConfirm({
  title,
  children,
  action,
  accept,
  close,
}: {
  title: string;
  children: React.ReactNode;
  action: string;
  accept: () => void;
  close: () => void;
}) {
  return (
    <Dialog
      tone="paper"
      paperPalette
      title={title}
      small
      feedback="warn"
      seal="赋"
      mobileVariant="confirm"
      className="talent-prompt"
      onClose={close}
    >
      <p>{children}</p>
      <div className="feedback-dialog-actions">
        <button type="button" onClick={close}>
          返回
        </button>
        <button type="button" className="primary" onClick={accept}>
          {action}
        </button>
      </div>
    </Dialog>
  );
}

export function TalentEditor({
  draft,
  form,
  timeoutSeconds,
  onSaved,
  onClose,
}: {
  draft: TalentDraft;
  form: Creation;
  timeoutSeconds?: number;
  onSaved: (item: CustomTalent) => void;
  onClose: () => void;
}) {
  const desktop = useDesktopFeedback();
  const [fields, setFields] = useState(() => fieldsOf(draft.original ?? draft.template));
  const [idea, setIdea] = useState('');
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState<'discard' | 'regenerate'>();
  const [failure, setFailure] = useState<{ message: string; conflict?: boolean }>();
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const area = useRef<HTMLDivElement>(null);
  const editScroll = useRef(0);
  const [id] = useState(() => draft.original?.id ?? createTalentId());
  const ai = useTalentCompletion({
    form,
    fields,
    idea,
    editorKey: id,
    onApply: setFields,
    busy: saving,
    timeoutSeconds,
  });
  const generating = ai.status === 'pending';
  const missing = keys.filter((key) => !fields[key].trim());
  function exit() {
    if (writing.current) return;
    ai.cancel();
    const initial = fieldsOf(draft.original ?? draft.template);
    if (idea || keys.some((key) => fields[key] !== initial[key])) setConfirm('discard');
    else onClose();
  }
  async function save(copy = false) {
    if (writing.current || generating) return;
    if (missing.length) {
      setFailure({ message: `请填写${labels[missing[0]]}，还有 ${missing.length} 项未完成。` });
      setPreview(false);
      requestAnimationFrame(() => area.current?.querySelector<HTMLElement>(`[name="${missing[0]}"]`)?.focus());
      return;
    }
    writing.current = true;
    setSaving(true);
    try {
      const item = { ...fields, id: copy ? createTalentId() : id };
      await talentLibrary.save(item, copy ? undefined : draft.original);
      onSaved(item);
    } catch (error) {
      setFailure(
        error instanceof TalentLibraryError
          ? { message: error.message, conflict: error.code === 'conflict' }
          : { message: '保存失败，草稿已保留。' }
      );
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  function field(key: keyof CustomTalentFields, rows?: number) {
    const input = {
      name: key,
      'aria-label': labels[key],
      maxLength: talentFieldLimits[key],
      value: fields[key],
      placeholder: hints[key],
      disabled: saving,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFields({ ...fields, [key]: e.currentTarget.value });
        if (!failure?.conflict) setFailure(undefined);
      },
    };
    return (
      <label className={`talent-field tf-${key}`}>
        <span>
          {labels[key]}
          <small aria-hidden="true">
            {fields[key].length} / {input.maxLength}
          </small>
        </span>
        {rows ? <textarea {...input} rows={rows} /> : <input {...input} />}
      </label>
    );
  }
  const status = {
    pending: '正在生成，修改内容会取消本次请求。',
    success: '补全完成，可继续修改。',
    cancelled: '已取消生成，草稿已保留。',
    idle: missing.length ? '仅补充空白项，使用正文模型。' : '已填完整，可手动修改或重新生成。',
    error: ai.error,
  }[ai.status];
  const footer = (
    <div className="talent-editor-foot">
      {failure ? (
        <span role="alert">{failure.message}</span>
      ) : (
        <span>
          {missing.length ? `已填写 ${keys.length - missing.length} / ${keys.length} 项` : '全部填写完成'}
          <span className="tf-wide"> · 保存后可在天赋库中选用</span>
        </span>
      )}
      <button type="button" disabled={saving} onClick={exit}>
        取消
      </button>
      {failure?.conflict ? (
        <button type="button" className="primary" disabled={saving || generating} onClick={() => void save(true)}>
          另存副本
        </button>
      ) : (
        <button type="button" className="primary" disabled={saving || generating} onClick={() => void save()}>
          保存到天赋库
        </button>
      )}
    </div>
  );
  function changeView() {
    setPreview(!preview);
    const body = area.current?.closest('.modal-body');
    if (!body) return;
    if (!preview) editScroll.current = body.scrollTop;
    requestAnimationFrame(() => {
      body.scrollTop = preview ? editScroll.current : 0;
    });
  }
  return (
    <>
      <Dialog
        title={draft.original ? '编辑天赋' : '创作天赋'}
        className="talent-studio"
        seal="赋"
        eyebrow="TALENT · 创角"
        mobileVariant="sheet"
        sheetFull
        fitVisualViewport
        onClose={exit}
        closeDisabled={saving}
        footer={footer}
        closeLabel="关闭天赋编辑器"
        beforeBody={
          !desktop && (
            <div className="talent-view">
              <button type="button" aria-pressed={!preview} onClick={() => preview && changeView()}>
                填写设定
              </button>
              <button type="button" aria-pressed={preview} onClick={() => !preview && changeView()}>
                天赋预览
              </button>
            </div>
          )
        }
      >
        <div className="talent-workspace" ref={area}>
          <div className="talent-fields" hidden={!desktop && preview}>
            <div className="talent-pair">
              {field('name')}
              {field('coreDomain')}
            </div>
            <div className="talent-idea">
              <label className="talent-field">
                <span>
                  天赋构思 <small>可选 · 仅用于补全</small>
                </span>
                <textarea
                  rows={2}
                  aria-label="天赋构思"
                  maxLength={talentIdeaLimit}
                  disabled={saving}
                  value={idea}
                  placeholder="写下一句话，或从上面的名字开始，让 AI 补全其余设定。"
                  onChange={(e) => setIdea(e.currentTarget.value)}
                />
              </label>
              <div className="creation-completion-actions">
                <span role={ai.status === 'error' ? 'alert' : 'status'} data-status={ai.status}>
                  {status}
                </span>
                <div>
                  {generating ? (
                    <button type="button" onClick={ai.cancel}>
                      取消生成
                    </button>
                  ) : (
                    <button type="button" disabled={saving} onClick={() => setConfirm('regenerate')}>
                      AI 重新生成
                    </button>
                  )}
                  <button
                    type="button"
                    className="creation-completion-button"
                    disabled={generating || saving || !missing.length}
                    aria-busy={generating}
                    aria-label="AI 智能补全"
                    onClick={() => void ai.generate()}
                  >
                    {generating ? '生成中…' : 'AI 智能补全'}
                  </button>
                </div>
              </div>
            </div>
            <h3>能力与机制</h3>
            {field('introduction', 3)}
            {field('mechanismName')}
            {field('mechanism', 3)}
            <h3>影响与边界</h3>
            <div className="talent-pair">
              {field('longTermImpact', 4)}
              {field('boundary', 4)}
            </div>
          </div>
          <aside
            aria-label="天赋预览"
            className="talent-proof"
            data-tone="paper"
            data-paper-palette=""
            hidden={!desktop && !preview}
          >
            <div className="talent-proof-title">
              <span>天赋预览</span>
              <small>人物档案</small>
            </div>
            <article className="talent-profile">
              <header className="talent-heading">
                <span className="talent-seal" aria-hidden="true">
                  赋
                </span>
                <div>
                  <p>{fields.coreDomain || '核心领域'}</p>
                  <h3>{fields.name || '未命名天赋'}</h3>
                </div>
              </header>
              <TalentDescription
                definition={{
                  ...fields,
                  introduction: fields.introduction || '能力介绍将在这里显示。',
                  longTermImpact: fields.longTermImpact || '尚未填写',
                  mechanismName: fields.mechanismName || '待命名',
                  mechanism: fields.mechanism || '尚未填写',
                  boundary: fields.boundary || '尚未填写',
                }}
              />
            </article>
          </aside>
        </div>
        {desktop && footer}
      </Dialog>
      {confirm === 'discard' && (
        <TalentConfirm title="放弃天赋草稿" action="放弃修改" accept={onClose} close={() => setConfirm(undefined)}>
          尚未保存的构思和修改将丢失。确定离开编辑器吗？
        </TalentConfirm>
      )}
      {confirm === 'regenerate' && (
        <TalentConfirm
          title="重新生成天赋"
          action="确认重新生成"
          accept={() => {
            setConfirm(undefined);
            void ai.generate(true);
          }}
          close={() => setConfirm(undefined)}
        >
          将根据当前构思重新生成全部七项设定，替换手动填写的内容。原天赋在保存前不会改变。
        </TalentConfirm>
      )}
    </>
  );
}
