import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useDesktopFeedback } from '../Feedback';
import { Dialog } from '../Dialog';
import { MiniCreationTicket, FullCreationTicket, TemplateChips, CreationReviewCard } from './MobileCreation';
import { CityCards, CityDetail, creationCityVisual } from './CityChoice';
import { blueprintScaleConflict, scaleKeys, scaleLabels, scaleMaximum } from '../../domain/openingScale';
import { officialCityForCode } from '../../domain/openingCity';
import { cnCityRegion } from '../../domain/cities/catalog';
import { useCreationTear } from './useCreationTear';
import { useCreationCompletion } from './useCreationCompletion';
import './creation-completion.css';
import './mobile-creation.css';
import { creationCityName, professions, professionCategories, professionProfile, validateStep, selectProfession } from './model';
import type { Creation } from './model';
import { Detail } from '../Dialog';
import { dateTime } from '../panels/playerView';
import { TalentProfile } from '../components/TalentProfile';
import { TalentPicker } from './TalentPicker';
import type { TalentId } from '../../domain/protagonist/talents';

import { appearanceTemplates, personalityTemplates } from './personTemplates';
import { ProfessionProfile } from '../components/ProfessionProfile';
import { OpeningPacks } from './OpeningPacksPanel';
import { CreationDossier, TemplateCards, creationStepHints, creationTint } from './DesktopCreation';
import './desktop-creation.css';
import '../city-art.css';
import './creation-difficulty.css';
import { OPENING_STORY_DIFFICULTY, STORY_DIFFICULTIES } from '../settings/storyDifficulty';
import type { StoryDifficulty } from '../settings/storyDifficulty';

const steps = ['基本信息', '职业与能力', '城市与背景', '初始同伴', '确认与开局'];
export function CreationWizard({
  form,
  onChange: saveForm,
  onCreate,
  busy,
  onExit,
  timeoutSeconds,
  difficulty: savedDifficulty,
}: {
  form: Creation;
  onChange: (form: Creation) => void;
  /** 确认创建时带上第五步选中的剧情难度（全局设置，由调用方写入）。 */
  onCreate: (difficulty: StoryDifficulty) => void;
  busy: boolean;
  onExit: () => void;
  timeoutSeconds?: number;
  /** 设置里已保存的剧情难度；从未选过时第五步默认「标准」。 */
  difficulty?: StoryDifficulty;
}) {
  const [error, setError] = useState('');
  const [difficulty, setDifficulty] = useState<StoryDifficulty>(savedDifficulty ?? OPENING_STORY_DIFFICULTY);
  // 创角途中在设置里（或另一个标签页）改了难度：第五步跟随最新设置，确认创建时不会把它改回旧值。
  // 之后在第五步再点选，以第五步为准——谁最后改，听谁的。
  const [syncedDifficulty, setSyncedDifficulty] = useState(savedDifficulty);
  if (syncedDifficulty !== savedDifficulty) {
    setSyncedDifficulty(savedDifficulty);
    setDifficulty(savedDifficulty ?? OPENING_STORY_DIFFICULTY);
  }
  const mobile=!useDesktopFeedback(),[preview,setPreview]=useState(false),[direction,setDirection]=useState('forward'),[showPreset,setShowPreset]=useState(form.profession!=='custom');
  const main=useRef<HTMLElement>(null),formRef=useRef<HTMLFormElement>(null),card=useRef<HTMLDivElement>(null),submitted=useRef(false);
  const resetTear=useRef<()=>void>(()=>{});
  const tear=useCreationTear(`${form.saveId}:${form.step}`,busy||!mobile||preview,()=>{
    if(document.querySelector('dialog:modal')){resetTear.current();return;}
    formRef.current?.requestSubmit();
  });
  resetTear.current=tear.reset;
  useEffect(()=>{tear.reset();},[form]);
  useEffect(()=>{setShowPreset(form.profession!=='custom');},[form.saveId]);
  useEffect(()=>{if(!busy)submitted.current=false;},[busy]);
  useLayoutEffect(()=>{
    if(!mobile)return;
    const update=()=>{const viewport=window.visualViewport;if(viewport?.scale!==1)return;main.current?.style.setProperty('--creation-height',`${viewport.height}px`);main.current?.style.setProperty('--creation-top',`${viewport.offsetTop}px`);};
    update();window.visualViewport?.addEventListener('resize',update);window.visualViewport?.addEventListener('scroll',update);return()=>{window.visualViewport?.removeEventListener('resize',update);window.visualViewport?.removeEventListener('scroll',update);};
  },[mobile]);
  useLayoutEffect(()=>{if(mobile&&card.current)card.current.scrollTop=0;},[form.step,mobile]);
  const { changeForm: onChange, statuses, generate } = useCreationCompletion(form, saveForm, busy, timeoutSeconds);
  const change = (patch: Partial<Creation>) => onChange({ ...form, ...patch });
  const chooseTalent = (id?: TalentId) => {
    const next = { ...form };
    if (id === undefined) delete next.talentId;
    else next.talentId = id;
    onChange(next);
  };
  function move(step: number) {
    try {
      if (step > form.step) validateStep(form);
      setError('');
      setDirection(step<form.step?'back':'forward');
      change({ step });
    } catch (e) {
      setError(e instanceof Error ? e.message : '请检查填写内容');
    }
  }
  const blueprintConflict = form.playMode === 'adventure' ? blueprintScaleConflict(form.cityWorldview ?? '', form.initialScale) : undefined;
  const needsBlueprint = form.playMode === 'adventure' && (!form.worldviewConfirmed || !form.cityWorldview?.trim() || Boolean(blueprintConflict));
  const profile = professionProfile(form);
  const category = form.professionCategory ?? professionCategories[0];
  const completionField = (
    field: keyof typeof statuses,
    label: string,
    value: string,
    changeValue: (value: string) => void,
    rows: number,
    options: { showLabel?: boolean; placeholder?: string; disabled?: boolean } = {},
  ) => {
    const status = statuses[field];
    const generating = status && 'pending' in status;
    const error = status && 'error' in status ? status.error : undefined;
    return <div className="creation-completion-field">
      <label>
        {options.showLabel ? label : null}
        <textarea aria-label={label} value={value} onChange={event => changeValue(event.target.value)}
          rows={rows} placeholder={options.placeholder} />
      </label>
      <div className="creation-completion-actions">
        {error && <span role="alert" className="creation-completion-error">{error}</span>}
        <button type="button" className="creation-completion-button" aria-label={`AI补全${label.replace(/（可选）$/u, '')}`}
          aria-busy={generating || undefined} disabled={busy || generating || options.disabled}
          title={options.disabled ? field === 'worldview' ? '可先修改已确认的设定' : '请先填写职业名称' : undefined} onClick={() => void generate(field)}>
          {generating ? '生成中…' : field === 'worldview' ? value.trim() ? 'AI 扩写' : 'AI 起草' : 'AI补全'}
        </button>
      </div>
    </div>;
  };
  const person = (key: 'name' | 'age', label: string) => (
    <label key={key}>
      {label}
      <input
        aria-label={label}
        value={form.person[key]}
        onChange={(e) => change({ person: { ...form.person, [key]: e.target.value } })}
        type={key === 'age' ? 'number' : 'text'}
        inputMode={mobile&&key==='age'?'numeric':undefined}
        min={key === 'age' ? 0 : undefined}
        required
      />
    </label>
  );
  const companion = (key: keyof Creation['companion'], label: string, multiline = false) => (
    <label key={key}>
      {label}
      {multiline ? (
        <textarea
          rows={3}
          value={form.companion[key]}
          onChange={(e) => change({ companion: { ...form.companion, [key]: e.target.value } })}
        />
      ) : (
        <input
          type={key === 'age' ? 'number' : 'text'}
          inputMode={mobile&&key==='age'?'numeric':undefined}
          min={key === 'age' ? 0 : undefined}
          required={['name', 'relationship'].includes(key)}
          value={form.companion[key]}
          onChange={(e) => change({ companion: { ...form.companion, [key]: e.target.value } })}
        />
      )}
    </label>
  );
  const tint = creationTint(form);
  const appearanceAndPersonality = (['appearance', 'personality'] as const).map((field) => {
    const label = field === 'appearance' ? '外貌' : '性格';
    const templates = field === 'appearance' ? appearanceTemplates : personalityTemplates;
    const key = field === 'appearance' ? 'appearanceTemplate' : 'personalityTemplate';
    const apply = (value: string) => change({ [key]: value, person: { ...form.person,
      [field]: templates.find((item) => item.name === value)?.description ?? form.person[field] } });
    return { field, label, templates, key, apply } as const;
  });
  const genderField = (
    <fieldset className="creation-gender">
      <legend>性别</legend>
      <div className="creation-options">
        {['男性', '女性'].map((gender) => <label key={gender} className="creation-choice">
          <input type="radio" name="gender" value={gender} required checked={form.person.gender === gender}
            onChange={() => change({ person: { ...form.person, gender } })} />{gender}
        </label>)}
      </div>
    </fieldset>
  );
  const customProfessionFields = (
    <div className="custom-profession">
      <label>职业名称<input value={form.customProfession} required
        onChange={(e) => change({ customProfession: e.target.value })} /></label>
      {completionField('profession','职业介绍',form.professionDescription ?? '',
        value => change({ professionDescription: value }), mobile ? 5 : 4, { showLabel: true, disabled: !form.customProfession.trim() })}
      <label>内置职业技能<textarea aria-label="内置职业技能" rows={4} value={form.skills} placeholder="每行一项"
        onChange={(e) => change({ skills: e.target.value, skillsSource: 'manual' })} /></label>
      <label>长期影响<textarea aria-label="长期影响" rows={mobile ? 5 : 4} value={form.professionLongTermImpact ?? ''}
        onChange={(e) => change({ professionLongTermImpact: e.target.value })} /></label>
    </div>
  );
  const professionHero = <ProfessionProfile hero={{ profession: profile.name, professionDescription: profile.description,
    professionLongTermImpact: profile.longTermImpact, skills: profile.skills }} />;
  const companionToggle = (
    <label className="toggle">
      <input
        type="checkbox"
        checked={form.hasCompanion}
        onChange={(e) => change({ hasCompanion: e.target.checked })}
      />
      <span>创建一名初始同伴</span>
    </label>
  );
  const companionHint = (
    <p className="muted">
      可完全跳过。同伴将作为特殊 NPC 保存；开局保护规则将在 AI 接入后执行。
    </p>
  );
  const heading = (
    <div className="section-heading">
      <div>
        <p className="eyebrow">A LIFE, UNWRITTEN</p>
        <h1>写下你是谁。</h1>
        <p className="muted">从一座真实的城市开始。此后的人生，由你选择。</p>
      </div>
      <button onClick={onExit} disabled={busy}>
        返回首页
      </button>
    </div>
  );
  const stepNav = (
    <nav className="steps" aria-label="角色创建步骤" style={mobile?{'--route-progress':`${(form.step-1)*25}%`} as CSSProperties:undefined}>
      {steps.map((label, index) => (
        <button
          disabled={busy}
          key={label}
          aria-label={mobile?label:undefined}
          className={index+1<form.step?'done':undefined}
          aria-current={form.step === index + 1 ? 'step' : undefined}
          onClick={() => move(index + 1)}
        >
          {mobile?<span>{index+1<form.step?'✓':''}</span>:<span aria-hidden="true">{index+1<form.step?'✓':<>0{index+1}</>}</span>}
          {mobile?['基本','职业','城市','同伴','确认'][index]:label}
        </button>
      ))}
    </nav>
  );
  const packs = <OpeningPacks form={form} onApply={onChange} busy={busy} />;
  const formElement = (
      <form ref={formRef}
        inert={busy}
        onSubmit={(e) => {
          e.preventDefault();
          if(busy||submitted.current)return;
          if (form.step < 5) move(form.step + 1);
          else {
            for (let step = 1; step <= 4; step++) {
              try {
                validateStep(form, step);
              } catch (e) {
                setError(e instanceof Error ? e.message : '请检查填写内容');
                change({ step });
                return;
              }
            }
            if (needsBlueprint) {
              setError('请先确认城市世界观，再开始初始化。'); return;
            }
            submitted.current=true;
            onCreate(difficulty);
          }
        }}
      >
        <div className={`creation-card ${mobile?`creation-step-${direction}`:`creation-stage creation-stage-${direction}`}`} key={form.step} ref={card}>
          <div className="section-heading">
            <div>
              <p className="eyebrow">STEP 0{form.step} / 05</p>
              <h2>{steps[form.step - 1]}</h2>
            </div>
            {!mobile&&<p className="creation-step-hint">{creationStepHints[form.step - 1]}</p>}
            <span className="tag">填写内容自动保留</span>
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {form.step === 1 && (mobile ? (
            <div className="form-grid">
              {person('name', '姓名')}
              {person('age', '年龄')}
              {genderField}
              <div className="creation-templates">
                {appearanceAndPersonality.map(({ field, label, templates, key, apply }) => <div key={field}>
                  <h3 className="creation-field-heading">{label}</h3><TemplateChips label={`${label}模板`} value={form[key]??'custom'} options={templates} onChange={apply}/>
                  {completionField(field,label,form.person[field],
                    value => change({ person: { ...form.person, [field]: value } }),4,{showLabel:true})}
                </div>)}
              </div>
            </div>
          ) : (
            <div className="creation-basics">
              <div className="creation-identity">
                {person('name', '姓名')}
                {person('age', '年龄')}
                {genderField}
              </div>
              <div className="creation-templates">
                {appearanceAndPersonality.map(({ field, label, templates, key, apply }) => <div key={field} className="creation-template-field">
                  <h3 className="creation-sub-heading">{label}<small>{field === 'appearance' ? '选模板会填入下方，可继续改写' : '同上'}</small></h3>
                  <TemplateCards label={`${label}模板`} value={form[key] ?? 'custom'} options={templates} onChange={apply} />
                  {completionField(field,label,form.person[field],
                    value => change({ person: { ...form.person, [field]: value } }),4)}
                </div>)}
              </div>
            </div>
          ))}
          {form.step === 2 && (mobile ? (
            <>
              <fieldset className="profession-picker">
                <legend className="sr-only">选择职业</legend>
                <label className="creation-choice mobile-profession-custom">
                  <input type="radio" name="profession" checked={form.profession === 'custom'}
                    onChange={() => onChange(selectProfession(form, 'custom'))} />自由选择
                </label>
                <nav className="profession-categories" aria-label="职业方向">
                  {professionCategories.map((name) => <button type="button" key={name}
                    aria-pressed={category === name && showPreset} onClick={() => {setShowPreset(true);change({ professionCategory: name });}}>{name}</button>)}
                  <button type="button" aria-pressed={!showPreset} onClick={()=>{setShowPreset(false);onChange(selectProfession(form,'custom'));}}>✎ 自由选择</button>
                </nav>
                <div className="profession-buttons">
                  {professions.filter((job) => job.category === category).map((job) => <div className={`creation-profession-card ${form.profession===job.name?'selected':''}`} key={job.name}>
                    <label className="creation-choice"><input type="radio" name="profession" checked={form.profession===job.name} onChange={()=>onChange(selectProfession(form,job.name))}/><span><b>{job.name}</b><small>{job.skills.slice(0,3).join(' · ')}</small></span></label>
                    {form.profession===job.name&&professionHero}
                  </div>)}
                </div>
              </fieldset>
              {form.profession === 'custom' ? customProfessionFields :
                <details className="creation-manual-skills"><summary>个人技能与专长{form.skillsSource==='manual'?' · 已保留手动技能':''}</summary><label>个人技能与专长<textarea aria-label="个人技能与专长" rows={3} value={form.skills} onChange={e=>change({skills:e.target.value,skillsSource:'manual'})}/></label></details>}
            </>
          ) : (
            <>
              <fieldset className="profession-picker creation-jobs">
                <legend className="sr-only">选择职业</legend>
                <div className="creation-jobs-categories">
                  <p className="creation-jobs-caption" aria-hidden="true">CATEGORY</p>
                  <nav className="profession-categories" aria-label="职业方向">
                    {professionCategories.map((name) => <button type="button" key={name}
                      aria-pressed={category === name} onClick={() => change({ professionCategory: name })}>
                      {name}<small aria-hidden="true">{professions.filter((job) => job.category === name).length}</small></button>)}
                  </nav>
                  <label className="creation-choice creation-job-free">
                    <input type="radio" name="profession" checked={form.profession === 'custom'}
                      onChange={() => onChange(selectProfession(form, 'custom'))} /><span aria-hidden="true">✎ </span>自由选择
                  </label>
                </div>
                <div className="profession-buttons creation-jobs-list">
                  <p className="creation-jobs-caption" aria-hidden="true">{category}</p>
                  {professions.filter((job) => job.category === category).map((job) => <label className="creation-choice creation-job" key={job.name}>
                    <input type="radio" name="profession" checked={form.profession===job.name} onChange={()=>onChange(selectProfession(form,job.name))}/>
                    <b>{job.name}</b><small aria-hidden="true">{job.skills.join(' · ')}</small>
                  </label>)}
                </div>
                <div className="creation-jobs-detail">
                  {form.profession === 'custom' ? <><p className="creation-jobs-kind">自由选择 · 自定义职业</p>{customProfessionFields}</>
                    : <><p className="creation-jobs-kind">{professions.find((job) => job.name === form.profession)?.category ?? category}</p>{professionHero}</>}
                </div>
              </fieldset>
              {form.profession !== 'custom' && <label className="creation-manual-skill">
                <span>个人技能与专长<small>{form.skillsSource === 'manual' ? '已保留手动技能' : '可选 · 每行一项'}</small></span>
                <textarea aria-label="个人技能与专长" rows={2} value={form.skills} placeholder="每行一项"
                  onChange={(e) => change({ skills: e.target.value, skillsSource: 'manual' })} /></label>}
            </>
          ))}
          {form.step === 2 && <TalentPicker value={form.talentId} onChange={chooseTalent} />}
          {form.step === 3 && (
            <div className="city-stage">
              <section>
                {mobile&&<p className="muted">选择起点，不限制未来的目的地。</p>}
                <CityCards form={form} mobile={mobile} onPick={city => change({ city })} />
                <CityDetail form={form} mobile={mobile}
                  onCustomCity={picked => {
                    const official = officialCityForCode(picked.code);
                    if (official) {
                      // 从自定义选择切到官方城市：与确认文案一致，清掉旧的自定义城市和介绍。
                      const next = { ...form, city: official, cityIntro: '' };
                      delete next.customCity;
                      onChange(next);
                      return;
                    }
                    const same = form.customCity?.id === picked.id;
                    change({ city: 'custom', customCity: { id: picked.id, name: picked.name, region: cnCityRegion(picked) }, cityIntro: same ? form.cityIntro : '' });
                  }}
                  introField={completionField('city', '城市介绍（可选）', form.cityIntro ?? '', value => change({ cityIntro: value }), mobile ? 4 : 3, {
                    showLabel: true, placeholder: '可以留空：只写城市名也能开局。也可以自己写几句，或点「AI补全」生成约 50～100 字的地域介绍。',
                  })} />
              </section>
              <section className="background-box">
                {completionField('background','人物背景（可选）',form.background,
                  value => change({ background: value }),mobile ? 5 : 4,{
                    showLabel:true,placeholder:'家庭、工作经历、个人秘密……也可以留白。切换城市不会改写这里的内容。',
                  })}
                <button type="button" className="text-button" onClick={() => move(4)}>
                  跳过背景，继续
                </button>
              </section>
            </div>
          )}
          {form.step === 4 && (
            <>
              {mobile ? <>{companionToggle}{companionHint}</> : <div className="creation-switch-card">{companionToggle}{companionHint}</div>}
              {form.hasCompanion && (
                <div className={mobile ? 'form-grid' : 'form-grid creation-companion-grid'}>
                  {companion('name', '同伴姓名')}
                  {companion('age', '同伴年龄（可选）')}
                  {companion('identity', '同伴身份')}
                  {companion('relationship', '与主角的关系')}
                  {companion('appearance', '同伴外貌', true)}
                  {companion('personality', '同伴性格', true)}
                  {companion('skills', '同伴能力（一行一项）', true)}
                  {companion('background', '同伴个人经历', true)}
                </div>
              )}
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setError('');
                  change({ hasCompanion: false, step: 5 });
                }}
              >
                跳过同伴，继续
              </button>
            </>
          )}
          {form.step === 5 && (
            <>
              {mobile&&<FullCreationTicket form={form} stub={<div className={`creation-ticket-stub ${tear.torn?'torn':''}`} {...tear.handlers} style={tear.drag?{transform:`translateY(${tear.drag*.6}px) rotate(${-tear.drag/12}deg)`}:undefined} aria-disabled={busy}><span>确认并创建存档<small>↓ 按住票根往下撕 · 生成可能产生费用</small></span><i aria-hidden="true"/></div>}/>}
              <div className="two-grid creation-review">
                <CreationReviewCard mobile={mobile} title="人物资料" index={1}>
                  <div className="section-heading">
                    <h3>人物资料</h3>
                    <button type="button" onClick={() => move(1)}>
                      修改基本信息
                    </button>
                  </div>
                  <dl>
                    <Detail label="姓名">{form.person.name}</Detail>
                    <Detail label="年龄">{form.person.age}</Detail>
                    <Detail label="性别">{form.person.gender}</Detail>
                    <Detail label="外貌">{form.person.appearance}</Detail>
                    <Detail label="性格">{form.person.personality}</Detail>
                    <Detail label="外貌模板">{form.appearanceTemplate === 'custom' ? '自由选择' : form.appearanceTemplate}</Detail>
                    <Detail label="性格模板">{form.personalityTemplate === 'custom' ? '自由选择' : form.personalityTemplate}</Detail>
                  </dl>
                </CreationReviewCard>
                <CreationReviewCard mobile={mobile} title="职业与起点" index={2}>
                  <div className="section-heading">
                    <h3>职业与起点</h3>
                    <button type="button" onClick={() => move(2)}>
                      修改职业
                    </button>
                  </div>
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
                  <dl>
                    <Detail label="城市">{creationCityName(form) || '未选择'}</Detail>
                    {form.city === 'custom' && form.cityIntro?.trim() && <Detail label="城市介绍">{form.cityIntro.trim()}</Detail>}
                    <Detail label="人物背景">{form.background}</Detail>
                  </dl>
                  <button type="button" onClick={() => move(3)}>
                    修改城市与背景
                  </button>
                </CreationReviewCard>
                <CreationReviewCard mobile={mobile} title="初始同伴" index={3}>
                  <div className="section-heading">
                    <h3>初始同伴</h3>
                    <button type="button" onClick={() => move(4)}>
                      修改同伴
                    </button>
                  </div>
                  {form.hasCompanion ? (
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
                  )}
                </CreationReviewCard>
                <CreationReviewCard mobile={mobile} title="开局准备" index={4}>
                  <h3>开局准备</h3>
                  <p>{form.openingTimePending ? '开局时间待确认' : `初始游戏时间：${dateTime(form.worldClock)}`}</p>
                  <p className="muted">
                    可以在开局偏好中指定故事年份、季节或日期；未指定时由 AI 在开局正文中根据剧情安排。请用明确年份，不以设备日期解释“今年”。首次正式结算后时间成为存档事实。资产、健康与天气等待开局确认，同伴关系倾向暂不作推断。
                  </p>
                </CreationReviewCard>
              </div>
              <fieldset className="creation-gender creation-difficulty">
                <legend>剧情难度</legend>
                <div className="creation-options" role="radiogroup" aria-label="剧情难度">
                  {STORY_DIFFICULTIES.map((item) => (
                    <label key={item.id} className="creation-choice">
                      <input type="radio" name="creation-difficulty" value={item.id} checked={item.id === difficulty}
                        onChange={() => setDifficulty(item.id)} />{item.name}
                    </label>
                  ))}
                </div>
                <p className="creation-difficulty-text" aria-live="polite">{STORY_DIFFICULTIES.find((item) => item.id === difficulty)?.text}</p>
                <p className="muted creation-difficulty-hint">所有存档共用这一档，确认创建时写入设置；之后可以在「设置 → 提示词」随时修改。</p>
              </fieldset>
              <label>
                开局偏好（可选）
                <textarea
                  value={form.openingPreference}
                  onChange={(e) => change({ openingPreference: e.target.value })}
                  rows={4}
                  placeholder="对故事起点的期待，将随开局草稿保存。"
                />
              </label>
              <section aria-label="世界观" className="creation-worldview">
                <fieldset className="creation-mode"><legend>游玩模式</legend>
                  {([['exploration','探索模式','从未知走向已知，在真实而复杂的都市社会中体验属于自己的人生。世界将随着你的经历、认知与探索逐渐展开。'],
                    ['adventure','冒险模式','从入局走向破局，在一个拥有完整社会格局、明暗势力与独立发展轨迹的动态世界中书写自己的人生。在正式回合中，各方也会推进独立事务。']] as const).map(([id,name,intro]) =>
                    <label key={id} className="creation-mode-choice"><span><input type="radio" name="play-mode" checked={(form.playMode ?? 'exploration') === id}
                      onChange={() => change({ playMode: id, worldviewConfirmed: false })}/> {name}</span><small>{intro}</small></label>)}
                  {form.playMode === 'adventure' && <small>正式开局后可分别开关三个阶段。关闭「场外与网络」会暂停后台组织、任务和事件的自主更新。</small>}
                </fieldset>
                {form.playMode === 'adventure' && <fieldset className="creation-mode"><legend>初始世界规模</legend>
                  <p>各项留给 AI 自主决定，也可选择首次建城的确切数量。官方机构需承担城市必要职能。</p>
                  <div className="creation-scale-fields">{scaleKeys.map(key => {
                    const minimum = key === 'government' ? 1 : 0;
                    return <label key={key}>{scaleLabels[key]}
                      <select value={form.initialScale?.[key] ?? ''} onChange={event => {
                        const scale = { ...form.initialScale };
                        if (event.target.value === '') delete scale[key];
                        else scale[key] = Number(event.target.value);
                        change({ initialScale: scale, worldviewConfirmed: false });
                      }}>
                        <option value="">AI 自主决定</option>
                        {Array.from({length: scaleMaximum[key] - minimum + 1}, (_, i) => minimum + i)
                          .map(n => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </label>;
                  })}</div>
                  <p>核心 NPC 统计城市特殊人物，创角同伴与普通生活人物单列。初始世界事件统计有非主角行动者的城市主事件，任务、子事件和日常记录单列。</p>
                  {Object.values(form.initialScale ?? {}).reduce<number>((sum, n) => sum + (n ?? 0), 0) >= 20 &&
                    <p role="status">较大规模的首次建城可能需要更多生成时间和 Token。</p>}
                </fieldset>}
                {form.playMode === 'adventure' && <fieldset className="creation-mode"><legend>城市世界观 · {creationCityName(form)}</legend>
                  {completionField('worldview','城市世界观',form.cityWorldview ?? '', value => change({ cityWorldview: value, worldviewConfirmed: false }), 12,
                    {placeholder:'写下一句构思或完整设定，也可以让 AI 起草、扩写，编辑后确认。',disabled:form.worldviewConfirmed})}
                  <button type="button" disabled={!form.cityWorldview?.trim() || form.worldviewConfirmed || Boolean(statuses.worldview && 'pending' in statuses.worldview)}
                    onClick={() => void generate('worldview',true)}>重新生成城市世界观</button>
                  <button type="button" onClick={() => change({ cityWorldview: '', worldviewConfirmed:false })}>清空重写</button>
                  {blueprintConflict && <p role="alert">{scaleLabels[blueprintConflict]}的数量与原稿冲突，请修改数量或原稿后重新确认。</p>}
                  <button type="button" disabled={!form.cityWorldview?.trim() || Boolean(blueprintConflict)}
                    onClick={() => { change({ worldviewConfirmed:!form.worldviewConfirmed }); setError(''); }}>{form.worldviewConfirmed ? '已确认 · 重新编辑' : '确认城市世界观'}</button>
                  <p>请核对原稿与所选数量。确认创建后，两者随存档锁定，仅供首次三个变量阶段建城；后续可在城市档案查阅原稿。</p>
                </fieldset>}
              </section>
              <p className="notice" id="opening-generation-notice">
                {form.playMode === 'adventure' ? '确认后创建存档并生成开局正文，三个变量阶段完成且有效规模符合设定后一次结算。生成可能产生费用。' :
                  '确认后创建存档并自动开始开局。生成可能产生费用。按已启用的阶段顺序生成候选，不会自动结算；未配置 AI 时会安全停止，设置后由你主动继续。'}
              </p>
            </>
          )}
        </div>
        <footer className="wizard-footer">
          <button
            type="button"
            disabled={form.step === 1 || busy}
            onClick={() => move(form.step - 1)}
          >
            {mobile?'上一步':<><span aria-hidden="true">← </span>上一步</>}
          </button>
          <span>{mobile?(form.step===5?'生成可能产生费用':<>0{form.step} / 05</>):<><b>0{form.step} / 05</b>{form.step<5?`下一步：${steps[form.step]}`:'确认后立档并自动开局'}</>}</span>
          <button className="primary" disabled={busy||tear.torn||(form.step === 5 && needsBlueprint)} type="submit" aria-describedby={form.step === 5 ? 'opening-generation-notice' : undefined}>
            {busy ? '正在保存…' : form.step === 5 ? '确认并创建存档' : '下一步 →'}
          </button>
        </footer>
      </form>
  );
  return (
    <main ref={main} data-profession-view={mobile?(showPreset?'preset':'custom'):undefined}
      className={`creation-page${mobile?' mobile-creation':' desktop-creation'}`}
      style={{'--tint':mobile?(form.step>=3?creationCityVisual(form).tint:'#c9a961'):tint} as CSSProperties}>
      {mobile ? <>
        <header className="creation-mobile-bar"><button type="button" disabled={busy} onClick={onExit}>‹ 首页</button><span><small>NEW LIFE</small>空白车票</span></header><MiniCreationTicket form={form} onPreview={()=>setPreview(true)}/>
        {heading}
        {stepNav}
        {packs}
        {formElement}
      </> : <>
        <div className="creation-dossier-col">
          {heading}
          <CreationDossier form={form} busy={busy} />
        </div>
        <div className="creation-desk">
          <div className="creation-rail">
            {stepNav}
            {packs}
          </div>
          {formElement}
        </div>
      </>}
      {mobile&&preview&&<Dialog title="车票预览" seal="票" mobileVariant="sheet" onClose={()=>setPreview(false)}><FullCreationTicket form={form} stub={<div className="creation-ticket-stub preview-only"><span>STATION 0{form.step} / 05<small>填完第 5 站即可撕票</small></span><i aria-hidden="true"/></div>}/></Dialog>}
    </main>
  );
}
