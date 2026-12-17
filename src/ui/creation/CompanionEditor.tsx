import type { ReactNode } from 'react';
import { haremGenderPreference, type HaremGenderPreference } from '../../domain/harem/schema';
import { FormalStatusSchema } from '../../domain/pureLove/schema';
import { partnerStatus } from '../panels/partnerLabels';
import { openingPartnerIssue, type CompanionDraft, type Creation } from './model';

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

export const preferenceLabels = { female: '仅女性', male: '仅男性', any: '不限性别' } as const;

export function CompanionPreference({ form, onChange }: {
  form: Creation;
  onChange: (preference: HaremGenderPreference) => void;
}) {
  return <fieldset className="creation-gender creation-preference">
    <legend>性别偏好</legend>
    <div className="creation-options">
      {(['female', 'male', 'any'] as const).map(value => <label key={value} className="creation-choice">
        <input type="radio" name="creation-preference" checked={haremGenderPreference(form) === value}
          onChange={() => onChange(value)} />{preferenceLabels[value]}
      </label>)}
    </div>
    <small className="muted">用于{form.relationshipMode === 'pureLove' ? '指定伴侣' : '后宫加入'}及私密档案，建档后可在「设置 → 写作」调整。</small>
  </fieldset>;
}

export function CompanionEditor({ form, row, index, mobile, briefField, onChange, onSelect, onRemove }: {
  form: Creation;
  row: CompanionDraft;
  index: number;
  mobile: boolean;
  briefField: ReactNode;
  onChange: (patch: Partial<CompanionDraft>) => void;
  onSelect: (selected: boolean) => void;
  onRemove: () => void;
}) {
  const title = `同伴 ${index + 1}`;
  const partner = row.openingPartner;
  const issue = partner && openingPartnerIssue(form, row);
  const edit = (key: keyof CompanionDraft['fields'], value: string) => onChange({ fields: { ...row.fields, [key]: value } });
  return <details className="creation-companion-card" aria-label={title} open>
    <summary><span>{title}{row.fields.name.trim() ? ` · ${row.fields.name}` : ''}</span>
      {partner && <small>伴侣档案</small>}</summary>
    <div className="creation-companion-fields">
      {(form.relationshipMode === 'pureLove' || row.gender) && <div className="creation-partner">
        {form.relationshipMode === 'pureLove' && <label className="creation-partner-choice">
          <input type="checkbox" checked={!!partner} onChange={e => onSelect(e.target.checked)} />指定为伴侣档案
        </label>}
        <label>同伴性别
          <select value={row.gender ?? ''} onChange={e => onChange({ gender: (e.target.value || undefined) as CompanionDraft['gender'] })}>
            <option value="">未填写</option>
            {row.gender === 'unknown' && <option value="unknown">未知</option>}
            <option value="female">女性</option>
            <option value="male">男性</option>
          </select>
        </label>
        {partner && <label>开局关系
          <select value={partner.status ?? ''} onChange={e => onChange({ openingPartner: {
            status: FormalStatusSchema.options.find(status => status === e.target.value),
          } })}>
            <option value="">{partnerStatus.unconfirmed}</option>
            {FormalStatusSchema.options.map(status => <option value={status} key={status}>{partnerStatus[status]}</option>)}
          </select>
        </label>}
        {partner && <small className="muted">仅指定档案不会确立恋爱关系，也不改变好感度。另选同伴会取消当前指定。</small>}
        {issue && <small role="status">{issue}</small>}
      </div>}
      <div className="creation-companion-brief">{briefField}</div>
      <div className={mobile ? 'form-grid' : 'form-grid creation-companion-grid'}>
        {shortFields.map(([key, label]) => <label key={key}>{key === 'age' && partner ? '同伴年龄' : label}
          <input type={key === 'age' ? 'number' : 'text'} inputMode={mobile && key === 'age' ? 'numeric' : undefined}
            value={row.fields[key]} onChange={event => edit(key, event.target.value)} />
        </label>)}
        {longFields.map(([key, label]) => <label key={key}>{label}
          <textarea rows={3} value={row.fields[key]} onChange={event => edit(key, event.target.value)} />
        </label>)}
      </div>
      <button type="button" className="text-button" aria-label={`删除${title}`} onClick={onRemove}>删除同伴</button>
    </div>
  </details>;
}
