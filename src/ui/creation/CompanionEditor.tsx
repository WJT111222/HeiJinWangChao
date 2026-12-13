import type { ReactNode } from 'react';
import type { CompanionDraft } from './model';

const shortFields = [
  ['name', '同伴姓名'],
  ['age', '同伴年龄（可选）'],
  ['identity', '同伴身份'],
  ['relationship', '与主角的关系'],
] as const;
const longFields = [
  ['appearance', '同伴外貌'],
  ['personality', '同伴性格'],
  ['skills', '同伴能力（一行一项）'],
  ['background', '同伴个人经历'],
] as const;

export function CompanionEditor({ row, index, mobile, briefField, onChange, onRemove }: {
  row: CompanionDraft;
  index: number;
  mobile: boolean;
  briefField: ReactNode;
  onChange: (changes: Partial<CompanionDraft['fields']>) => void;
  onRemove: () => void;
}) {
  const title = `同伴 ${index + 1}`;
  return <details className="creation-companion-card" aria-label={title} open>
    <summary><span>{title}{row.fields.name.trim() ? ` · ${row.fields.name}` : ''}</span></summary>
    <div className="creation-companion-fields">
      <div className="creation-companion-brief">{briefField}</div>
      <div className={mobile ? 'form-grid' : 'form-grid creation-companion-grid'}>
        {shortFields.map(([key, label]) => <label key={key}>{label}
          <input type={key === 'age' ? 'number' : 'text'} inputMode={mobile && key === 'age' ? 'numeric' : undefined}
            value={row.fields[key]} onChange={event => onChange({ [key]: event.target.value })} />
        </label>)}
        {longFields.map(([key, label]) => <label key={key}>{label}
          <textarea rows={3} value={row.fields[key]} onChange={event => onChange({ [key]: event.target.value })} />
        </label>)}
      </div>
      <button type="button" className="text-button" aria-label={`删除${title}`} onClick={onRemove}>删除同伴</button>
    </div>
  </details>;
}
