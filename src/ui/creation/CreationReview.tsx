import type { ReactNode } from 'react';
import { Detail } from '../Dialog';
import { TalentProfile } from '../components/TalentProfile';
import { ProfessionProfile } from '../components/ProfessionProfile';
import { STORY_DIFFICULTIES, type StoryDifficulty } from '../settings/storyDifficulty';
import { createSystemConfig } from '../../domain/systemFlow/templates';
import { scaleKeys, scaleLabels } from '../../domain/openingScale';
import { cities, creationCityName, creationStep, professionProfile, type Creation } from './model';
import { CreationReviewCard } from './MobileCreation';

export function CreationReview({ form, difficulty, mobile, onEdit }: {
  form: Creation; difficulty: StoryDifficulty; mobile: boolean; onEdit: (step: number) => void;
}) {
  const profile = professionProfile(form);
  const config = form.systemConfig;
  const cityIntro = form.city === 'custom' ? form.cityIntro?.trim() : cities.find(city => city.id === form.city)?.description;
  const scale = scaleKeys.filter(key => form.initialScale?.[key] !== undefined)
    .map(key => `${scaleLabels[key]} ${form.initialScale?.[key]}`).join(' · ');
  const card = (step: number, title: string, details: ReactNode) => (
    <CreationReviewCard mobile={mobile} title={title} index={step}>
      <div className="section-heading">
        <h3>{title}</h3>
        <button type="button" onClick={() => onEdit(step)}>修改{title}</button>
      </div>
      {details}
    </CreationReviewCard>
  );
  return <div className="two-grid creation-review">
    {card(creationStep.playMode, '玩法', <dl>
      <Detail label="游玩模式">{form.playMode === 'adventure' ? '冒险模式' : '探索模式'}</Detail>
      <Detail label="剧情难度">{STORY_DIFFICULTIES.find(item => item.id === difficulty)?.name}</Detail>
      <Detail label="开局系统">{config ? config.name.trim() || createSystemConfig(config.templateId).name : '不绑定系统'}</Detail>
      {config?.personality && <Detail label="系统人格">{config.personality}</Detail>}
    </dl>)}
    {card(creationStep.city, '城市与世界', <dl>
      <Detail label="城市">{creationCityName(form) || '未选择'}</Detail>
      {cityIntro && <Detail label="城市介绍">{cityIntro}</Detail>}
      {form.playMode === 'adventure' && <>
        <Detail label="城市世界观">{form.cityWorldview?.trim() || '未填写'}</Detail>
        <Detail label="初始世界规模">{scale || 'AI 自主决定'}</Detail>
      </>}
    </dl>)}
    {card(creationStep.protagonist, '主角', <dl>
        <Detail label="姓名">{form.person.name}</Detail>
        <Detail label="年龄">{form.person.age}</Detail>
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
      <TalentProfile talentId={form.talentId} />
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
    {card(creationStep.companion, '同伴',
      form.hasCompanion ? (
        <dl>
          {Object.entries({
            姓名: form.companion.name,
            年龄: form.companion.age,
            身份: form.companion.identity,
            外貌: form.companion.appearance,
            性格: form.companion.personality,
            能力: form.companion.skills,
            个人经历: form.companion.background,
            与主角的关系: form.companion.relationship,
          }).map(([label, value]) => (
            <Detail key={label} label={label}>
              {value}
            </Detail>
          ))}
        </dl>
      ) : (
        <p className="muted">未创建同伴</p>
      )
    )}
  </div>;
}
