import type { ReactNode } from 'react';
import { Detail } from '../Dialog';
import { TalentProfile } from '../components/TalentProfile';
import { ProfessionProfile } from '../components/ProfessionProfile';
import { STORY_DIFFICULTIES, type StoryDifficulty } from '../settings/storyDifficulty';
import { createSystemConfig } from '../../domain/systemFlow/templates';
import { officialCityForCode, openingCities, openingCityTimeZone } from '../../domain/openingCity';
import { scaleKeys, scaleLabels } from '../../domain/openingScale';
import { openingEdition } from '../../domain/worldbook/mainWorldbook';
import { creationBirthday, creationClock, creationCompanions, creationCustomCity, creationStep, professionProfile, type Creation } from './model';
import { creationCurrencyLabel, creationScope, internationalCityIssue } from './cityDraft';
import { BirthDateSchema, personAge } from '../../domain/birthdays';
import type { BirthDate } from '../../domain/birthdays';
import { CreationReviewCard } from './MobileCreation';
import { partnerStatus } from '../panels/partnerLabels';
import { haremGenderPreference } from '../../domain/harem/schema';
import { preferenceLabels } from './CompanionEditor';
import { isSupportedTimeZone } from '../../domain/localTime';
import { CityZoneNotice } from './CityZoneNotice';
import { sameTimeZone, type CreationZone } from './useCityDefaultTimeZone';
import './creation-review.css';

const months = Array.from({ length: 12 }, (_, index) => index + 1);

type ZoneProps = { check?: CreationZone; onRestoreZone?: (zone: string) => void };

function CityReview({ form, check, onRestoreZone }: { form: Creation } & ZoneProps) {
  const scope = creationScope(form);
  const edition = openingEdition(scope, form.officialEdition);
  const city = form.city === 'custom' ? creationCustomCity(form) : undefined;
  const id = form.city !== 'custom' ? form.city : city && 'code' in city ? officialCityForCode(city.code) : undefined;
  const official = id && openingCities[id];
  const name = official?.name ?? city?.name;
  const localName = city && 'geography' in city ? city.geography.localName : undefined;
  const zone = openingCityTimeZone(id ?? city?.id, city);
  const catalogCity = city && 'geography' in city && city.geography.source === 'geonames' ? city : undefined;
  const defaultTimeZone = check?.defaultTimeZone;
  const intro = official?.intro ?? (city && form.cityIntro?.trim());
  const issue = internationalCityIssue(form);
  const scale = scaleKeys.filter(key => form.initialScale?.[key] !== undefined)
    .map(key => `${scaleLabels[key]} ${form.initialScale?.[key]}`).join(' · ');
  return <>
    <dl className="creation-review-city">
      <Detail label="开局地域">{scope === 'international' ? '国际开局' : '中国开局'}</Detail>
      <Detail label="城市">{name || '未选择'}</Detail>
      {localName && localName !== name && <Detail label="当地名称">{localName}</Detail>}
      {city && !official && <Detail label="所属地区">{city.region}</Detail>}
      <Detail label="城市时区">{zone || '待确认'}</Detail>
      {catalogCity && !check?.loading && (!defaultTimeZone || !zone || !sameTimeZone(zone, defaultTimeZone)) &&
        <Detail label="城市默认时区">{defaultTimeZone ?? '无法获取'}</Detail>}
      {!form.clockMode && !form.openingTimePending && <Detail label="开局日历">UTC+08:00（旧草稿）</Detail>}
      <Detail label="建议币种">{creationCurrencyLabel(form)}</Detail>
      <Detail label="官方世界书">{edition === 'v3' ? 'V3.0 · 全球篇' : 'V2.0 · 现代中国'}</Detail>
      {intro && <Detail label="城市介绍">{intro}</Detail>}
      {form.playMode === 'adventure' && <>
        <Detail label="城市世界观">{form.cityWorldview?.trim() || '未填写'}</Detail>
        <Detail label="初始世界规模">{scale || 'AI 自主决定'}</Detail>
      </>}
    </dl>
    {check && catalogCity && <>
      <CityZoneNotice check={check} confirmed={check.confirmed} zone={check.zone}/>
      {check.pending && !issue && <div className="review-zone-actions">
        {defaultTimeZone && <>
          <p role="status">当前时区与城市默认时区不同。故事时间及夏令时将按你选择的时区计算。</p>
          <button type="button" disabled={!isSupportedTimeZone(defaultTimeZone)}
            onClick={() => onRestoreZone?.(defaultTimeZone)}>恢复默认时区</button>
        </>}
        <button type="button" onClick={check.accept}>{defaultTimeZone ? '使用自定义时区' : '使用当前时区'}</button>
      </div>}
    </>}
    {issue && <p className="muted" role="status">{issue} 选择“修改城市与世界”继续。</p>}
  </>;
}

function BirthdayFields({ value, pendingTime, onChange }: {
  value: BirthDate; pendingTime?: boolean; onChange: (birthday: BirthDate) => void;
}) {
  const daysInMonth = (year: number | undefined, month: number) => {
    const date = new Date(0);
    date.setUTCFullYear(year ?? 2000, month, 0);
    return date.getUTCDate();
  };
  function edit(year: number | undefined, month: number, day: number) {
    if (year !== undefined && (!Number.isInteger(year) || year < 1 || year > 9999)) return;
    const next = BirthDateSchema.safeParse({ year, month, day: Math.min(day, daysInMonth(year, month)) });
    if (next.success) onChange(next.data);
  }
  return <>
    <div className="creation-birthday">
      <label>年<input type="number" inputMode="numeric" min={1} max={9999} aria-label="出生年份"
        placeholder="待确定" value={value.year ?? ''} onChange={e => edit(e.target.value ? e.target.valueAsNumber : undefined, value.month, value.day)} /></label>
      <label>月<select aria-label="出生月份" value={value.month} onChange={e => edit(value.year, Number(e.target.value), value.day)}>
        {months.map(month => <option key={month} value={month}>{month}</option>)}
      </select></label>
      <label>日<select aria-label="出生日期" value={value.day} onChange={e => edit(value.year, value.month, Number(e.target.value))}>
        {Array.from({ length: daysInMonth(value.year, value.month) }, (_, day) => <option key={day + 1} value={day + 1}>{day + 1}</option>)}
      </select></label>
    </div>
    {value.year === undefined && <small className="muted">{pendingTime
      ? '出生年份会在开局时间确定后按填写的年龄推算。'
      : '按开局日期和填写的年龄无法推算有效的出生年份，已保留生日月日。'}</small>}
  </>;
}

export function CreationReview({ form, difficulty, mobile, onEdit, onBirthdayChange, check, onRestoreZone }: {
  form: Creation; difficulty: StoryDifficulty; mobile: boolean; onEdit: (step: number) => void;
  onBirthdayChange: (birthday: BirthDate) => void;
} & ZoneProps) {
  const profile = professionProfile(form);
  const birthday = creationBirthday(form);
  const age = birthday && !form.openingTimePending
    ? personAge({ birthDate: birthday }, creationClock(form)) ?? form.person.age : form.person.age;
  const config = form.systemConfig;
  const companions = creationCompanions(form);
  const partner = companions.find(row => row.openingPartner);
  const pureLove = form.relationshipMode === 'pureLove';
  const card = (step: number, title: string, details: ReactNode) => (
    <CreationReviewCard mobile={mobile} title={title} index={step}>
      <div className="section-heading">
        <h3>{title}</h3>
        <button type="button" onClick={() => onEdit(step)}>修改{title}</button>
      </div>
      {details}
    </CreationReviewCard>
  );
  return <div className="two-grid creation-review" data-custom-talent={form.customTalent ? "" : undefined}>
    {card(creationStep.playMode, '玩法', <dl>
      <Detail label="游玩模式">{form.playMode === 'adventure' ? '冒险模式' : '探索模式'}</Detail>
      <Detail label="情感模式">{pureLove ? '纯爱模式' : '后宫模式'}</Detail>
      {(pureLove || form.haremGenderPreference) && <Detail label="性别偏好">{preferenceLabels[haremGenderPreference(form)]}</Detail>}
      {pureLove && <Detail label="伴侣档案">{partner
        ? `${partner.fields.name} · ${partnerStatus[partner.openingPartner?.status ?? 'unconfirmed']}` : '未指定'}</Detail>}
      <Detail label="剧情难度">{STORY_DIFFICULTIES.find(item => item.id === difficulty)?.name}</Detail>
      <Detail label="开局系统">{config ? config.name.trim() || createSystemConfig(config.templateId).name : '不绑定系统'}</Detail>
      {config?.personality && <Detail label="系统人格">{config.personality}</Detail>}
    </dl>)}
    {card(creationStep.city, '城市与世界', <CityReview form={form} check={check} onRestoreZone={onRestoreZone} />)}
    {card(creationStep.protagonist, '主角', <dl>
        <Detail label="姓名">{form.person.name}</Detail>
        <Detail label="年龄">{age}</Detail>
        {birthday && <Detail label="生日"><BirthdayFields value={birthday} pendingTime={form.openingTimePending} onChange={onBirthdayChange} /></Detail>}
        <Detail label="性别">{form.person.gender}</Detail>
        <Detail label="外貌">{form.person.appearance}</Detail>
        <Detail label="性格">{form.person.personality}</Detail>
        <Detail label="外貌模板">{form.appearanceTemplate === 'custom' ? '自由选择' : form.appearanceTemplate}</Detail>
        <Detail label="性格模板">{form.personalityTemplate === 'custom' ? '自由选择' : form.personalityTemplate}</Detail>
        <Detail label="人物背景">{form.background}</Detail>
        <Detail label="开局所属势力">{form.openingFaction?.name.trim()
          ? [form.openingFaction.name.trim(), form.openingFaction.position.trim()].filter(Boolean).join(' · ')
          : '未指定'}</Detail>
    </dl>)}
    {card(creationStep.profession, '职业与能力', <>
      <ProfessionProfile hero={{ profession: profile.name, professionDescription: profile.description,
        professionLongTermImpact: profile.longTermImpact, skills: profile.skills }} />
      <TalentProfile talentId={form.talentId} customTalent={form.customTalent} />
      <details>
        <summary>完整职业表单</summary>
        <dl>
          <Detail label="职业分类">{form.professionCategory}</Detail>
          <Detail label="技能模式">{form.skillsSource === 'manual' ? '手动技能' : form.skillsSource === 'automatic' ? '自动技能' : '未设置'}</Detail>
          <Detail label="技能原文">{form.skills}</Detail>
          <Detail label="自定义职业">{form.customProfession}</Detail>
          <Detail label="自定义介绍">{form.professionDescription}</Detail>
          <Detail label="自定义长期影响">{form.professionLongTermImpact}</Detail>
        </dl>
        {form.customProfile && <section aria-label="保留的自定义职业">
          <h4>保留的自定义职业</h4>
          <dl>{Object.entries({ 名称: form.customProfile.name, 介绍: form.customProfile.description,
            技能: form.customProfile.skills, 长期影响: form.customProfile.longTermImpact }).map(([label, value]) =>
            <Detail label={label} key={label}>{value}</Detail>)}</dl>
        </section>}
      </details>
    </>)}
    {card(creationStep.companion, '同伴', companions.length
      ? companions.map(({ id, fields, gender }, index) => <section key={id}>
        <h4>同伴 {index + 1} · {fields.name}</h4>
        <dl>{Object.entries({
          姓名: fields.name, 年龄: fields.age, ...(gender && { 性别: gender === 'male' ? '男性' : gender === 'female' ? '女性' : '未知' }),
          身份: fields.identity, 外貌: fields.appearance,
          性格: fields.personality, 能力: fields.skills, 个人经历: fields.background, 与主角的关系: fields.relationship,
        }).map(([label, value]) => <Detail key={label} label={label}>{value}</Detail>)}</dl>
      </section>)
      : <p className="muted">未创建同伴</p>
    )}
  </div>;
}
