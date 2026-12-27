import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useDesktopFeedback } from '../Feedback';
import { Dialog } from '../Dialog';
import { MiniCreationTicket, FullCreationTicket, TemplateChips } from './MobileCreation';
import { useCreationZone } from './useCityDefaultTimeZone';
import { CreationReview } from './CreationReview';
import { CreationSystemPicker } from './CreationSystemPicker';
import { CityScope } from './CityScope';
import { creationScope, internationalCityIssue } from './cityDraft';
import { CityCards, CityDetail, creationCityVisual } from './CityChoice';
import { scaleKeys, scaleLabels } from '../../domain/openingScale';
import { officialCityForCode } from '../../domain/openingCity';
import { cnCityRegion } from '../../domain/cities/catalog';
import { useCreationTear } from './useCreationTear';
import { useCreationCompletion, type CompletionField } from './useCreationCompletion';
import './creation-completion.css';
import './mobile-creation.css';
import { creationCityName, creationClock, creationStep, editCreationAge, editCreationBirthday, professions, professionCategories, professionProfile, validateStep, selectProfession } from './model';
import { CompanionEditor, CompanionPreference } from './CompanionEditor';
import { blankCompanion, creationCompanions, maxInitialCompanions, newCompanionDraft, selectOpeningPartner, type CompanionDraft } from './model';
import type { Creation } from './model';
import { dateTime } from '../panels/playerView';
import { TalentPicker } from './TalentPicker';
import type { CustomTalent } from '../../domain/protagonist/customTalent';
import type { TalentId } from '../../domain/protagonist/talents';

import { appearanceTemplates, personalityTemplates } from './personTemplates';
import { ProfessionProfile } from '../components/ProfessionProfile';
import { OpeningPacks } from './OpeningPacksPanel';
import { CreationDossier, TemplateCards, creationSteps, creationStepHints, creationTint } from './DesktopCreation';
import './desktop-creation.css';
import '../city-art.css';
import './creation-difficulty.css';
import './creation-appearance.css';
import { OPENING_STORY_DIFFICULTY, STORY_DIFFICULTIES } from '../settings/storyDifficulty';
import type { StoryDifficulty } from '../settings/storyDifficulty';

const InternationalOpening = lazy(() => import('./InternationalOpening'));

function validateWizardStep(form: Creation, step: number) {
  if (step === creationStep.city) {
    const issue = internationalCityIssue(form);
    if (issue) throw new Error(issue);
  }
  validateStep(form, step);
}

const shortSteps = ['玩法', '城市', '主角', '职业', '同伴', '确认'];
export function CreationWizard({
  form,
  onChange: saveForm,
  onResetDraft,
  onCreate,
  busy,
  onExit,
  topControls,
  faultNotice,
  timeoutSeconds,
  difficulty: savedDifficulty,
}: {
  form: Creation;
  onChange: (form: Creation) => void;
  onResetDraft?: () => boolean;
  /** 确认创建时带上玩法页选中的剧情难度（全局设置，由调用方写入）。 */
  onCreate: (difficulty: StoryDifficulty) => void;
  busy: boolean;
  onExit: () => void;
  topControls?: ReactNode;
  faultNotice?: ReactNode;
  timeoutSeconds?: number;
  /** 设置里已保存的剧情难度；从未选过时玩法页默认「标准」。 */
  difficulty?: StoryDifficulty;
}) {
  const [error, setError] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const pendingDifficulty = form.pendingDifficulty;
  const difficulty = pendingDifficulty && pendingDifficulty.basedOn === savedDifficulty
    ? pendingDifficulty.selected : savedDifficulty ?? OPENING_STORY_DIFFICULTY;
  const mobile=!useDesktopFeedback(),[preview,setPreview]=useState(false),[direction,setDirection]=useState('forward'),[showPreset,setShowPreset]=useState(form.profession!=='custom');
  const main=useRef<HTMLElement>(null),formRef=useRef<HTMLFormElement>(null),card=useRef<HTMLDivElement>(null),submitted=useRef(false);
  const resetTear=useRef<()=>void>(()=>{});
  const zoneCheck = useCreationZone(form);
  const zoneBlocked = zoneCheck.loading || zoneCheck.pending;
  const reviewBlocked = form.step === creationStep.confirm && zoneBlocked;
  const tear=useCreationTear(`${form.saveId}:${form.step}`,busy||!mobile||preview||reviewBlocked,()=>{
    if(document.querySelector('dialog:modal')){resetTear.current();return;}
    formRef.current?.requestSubmit();
  });
  resetTear.current=tear.reset;
  useEffect(()=>{tear.reset();},[form]);
  useEffect(()=>{setShowPreset(form.profession!=='custom');},[form.saveId]);
  useEffect(()=>{if(!busy)submitted.current=false;},[busy]);
  useLayoutEffect(()=>{
    if(!mobile)return;
    const update=()=>{const viewport=window.visualViewport;if(viewport?.scale!==1)return;main.current?.toggleAttribute('data-low-viewport', viewport.height < 550);main.current?.style.setProperty('--creation-height',`${viewport.height}px`);main.current?.style.setProperty('--creation-top',`${viewport.offsetTop}px`);};
    update();window.visualViewport?.addEventListener('resize',update);window.visualViewport?.addEventListener('scroll',update);return()=>{window.visualViewport?.removeEventListener('resize',update);window.visualViewport?.removeEventListener('scroll',update);};
  },[mobile]);
  useLayoutEffect(()=>{if(mobile&&card.current)card.current.scrollTop=0;},[form.step,mobile]);
  const { changeForm: onChange, statuses, generate, cancelPending } = useCreationCompletion(form, saveForm, busy, timeoutSeconds);
  const change = (patch: Partial<Creation>) => onChange({ ...form, ...patch });
  const companions = creationCompanions(form);
  const changeCompanion = (id: string, patch: Partial<CompanionDraft>) => {
    setError('');
    change({ companions: companions.map(row => row.id === id ? { ...row, ...patch } : row) });
  };
  // 另一标签页或设置面板后来选定的难度优先；确认创建前只编辑本地草稿。
  useEffect(() => {
    if (!pendingDifficulty || pendingDifficulty.basedOn === savedDifficulty) return;
    const next = { ...form };
    delete next.pendingDifficulty;
    onChange(next);
  }, [form, onChange, pendingDifficulty, savedDifficulty]);
  const chooseTalent = (choice?: TalentId | CustomTalent) => {
    const next = { ...form };
    delete next.talentId;
    delete next.customTalent;
    if (typeof choice === 'string') next.talentId = choice;
    else if (choice) next.customTalent = { ...choice };
    onChange(next);
  };
  const [editingReview, setEditingReview] = useState(false);
  const nextStep = editingReview ? creationStep.confirm : form.step + 1;
  function move(step: number, fromReview = false) {
    try {
      // 从城市页退回玩法后，跨步导航仍要先完成校时。
      if (form.step < creationStep.city && step > creationStep.city &&
        (form.manualCityDraft?.timeZonePending || form.cityTimeZoneDraft !== undefined)) step = creationStep.city;
      if (step > creationStep.city && step > form.step && zoneBlocked && form.step <= creationStep.city) {
        if (form.step === creationStep.city) {
          if (zoneCheck.loading) return;
          throw new Error('请先在行旅档案中确认时区。');
        }
        step = creationStep.city;
      }
      if (step > form.step) validateWizardStep(form, form.step);
      setError('');
      setDirection(step<form.step?'back':'forward');
      setEditingReview(fromReview);
      change({ step, ...(form.step === creationStep.city && step > form.step && { cityConfirmed: true }) });
    } catch (e) {
      setError(e instanceof Error ? e.message : '请检查填写内容');
      if (form.step === creationStep.city) card.current?.scrollTo({ top: 0 });
    }
  }
  const profile = professionProfile(form);
  const category = form.professionCategory ?? professionCategories[0];
  const completionField = (
    field: CompletionField,
    label: string,
    value: string,
    changeValue: (value: string) => void,
    rows: number,
    options: { showLabel?: boolean; placeholder?: string; disabled?: boolean; companionId?: string } = {},
  ) => {
    const status = options.companionId ? statuses[`companion:${options.companionId}`] : statuses[field];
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
          title={options.disabled ? '请先填写职业名称' : undefined} onClick={() => void generate(field, false, options.companionId)}>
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
        onChange={e => change({ person: key === 'age' ? editCreationAge(form, e.target.value) : { ...form.person, name: e.target.value } })}
        type={key === 'age' ? 'number' : 'text'}
        inputMode={mobile&&key==='age'?'numeric':undefined}
        min={key === 'age' ? 0 : undefined}
        required
      />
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
    <nav className="steps" aria-label="角色创建步骤" style={mobile?{'--route-progress':`${(form.step-1)*100/(creationSteps.length-1)}%`} as CSSProperties:undefined}>
      {creationSteps.map((label, index) => (
        <button
          disabled={busy}
          key={label}
          aria-label={mobile?label:undefined}
          className={index+1<form.step?'done':undefined}
          aria-current={form.step === index + 1 ? 'step' : undefined}
          onClick={() => move(index + 1)}
        >
          {mobile?<span>{index+1<form.step?'✓':''}</span>:<span aria-hidden="true">{index+1<form.step?'✓':<>0{index+1}</>}</span>}
          {mobile?shortSteps[index]:label}
        </button>
      ))}
    </nav>
  );
  const packs = <OpeningPacks form={form} busy={busy} onApply={next => {
    zoneCheck.forget();
    // 开局包只替换人物等开局资料，沿用当前草稿选中的全局难度。
    onChange(pendingDifficulty && pendingDifficulty.basedOn === savedDifficulty ? { ...next, pendingDifficulty } : next);
    setEditingReview(false);
  }} />;
  const international = creationScope(form) === 'international';
  const cityIntroField = form.step === creationStep.city && completionField(
    'city', '城市介绍（可选）', form.cityIntro ?? '', value => change({ cityIntro: value }), mobile ? 4 : 3, {
      showLabel: true,
      placeholder: international ? '写下街景与生活印象，或交给 AI 补全。'
        : '可以留空：只写城市名也能开局。也可以自己写几句，或点「AI补全」生成约 50～100 字的地域介绍。',
    });
  const formElement = (
      <form ref={formRef}
        inert={busy}
        onSubmit={(e) => {
          e.preventDefault();
          if(busy||submitted.current||reviewBlocked)return;
          if (form.step < creationStep.confirm) move(nextStep);
          else {
            for (let step = 1; step < creationStep.confirm; step++) {
              try {
                validateWizardStep(form, step);
              } catch (e) {
                setError(e instanceof Error ? e.message : '请检查填写内容');
                setEditingReview(true);
                change({ step });
                return;
              }
            }
            submitted.current=true;
            onCreate(difficulty);
          }
        }}
      >
        <div className={`creation-card ${mobile?`creation-step-${direction}`:`creation-stage creation-stage-${direction}`}`} key={form.step} ref={card}>
          <div className="section-heading">
            <div>
              <p className="eyebrow">STEP 0{form.step} / 0{creationSteps.length}</p>
              <h2>{creationSteps[form.step - 1]}</h2>
            </div>
            {!mobile&&<p className="creation-step-hint">{creationStepHints[form.step - 1]}</p>}
            <span className="creation-draft-actions">
              <span className="tag">填写内容自动保留</span>
              {onResetDraft && <button type="button" className="creation-reset-button" disabled={busy}
                onClick={() => setConfirmReset(true)}>清空重填</button>}
            </span>
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {form.step === creationStep.playMode && (
            <div className="creation-worldview">
              <fieldset className="creation-mode"><legend>游玩模式</legend>
                {([['exploration','探索模式','从未知走向已知，在真实而复杂的都市社会中体验属于自己的人生。世界将随着你的经历、认知与探索逐渐展开。'],
                  ['adventure','冒险模式','从入局走向破局，在一个拥有完整社会格局、明暗势力与独立发展轨迹的动态世界中书写自己的人生。在正式回合中，各方也会推进独立事务。']] as const).map(([id,name,intro]) =>
                  <label key={id} className="creation-mode-choice"><span><input type="radio" name="play-mode" checked={(form.playMode ?? 'exploration') === id}
                    onChange={() => change({ playMode: id })}/> {name}</span><small>{intro}</small></label>)}
                {form.playMode === 'adventure' && <small>正式开局后可分别开关三个阶段。关闭「场外与网络」会暂停后台组织、任务和事件的自主更新。</small>}
              </fieldset>
              <fieldset className="creation-mode"><legend>情感模式</legend>
                {([['harem', '后宫模式', '可以发展多段伴侣关系，体验不同人物之间的情感互动与家庭发展。'],
                  ['pureLove', '纯爱模式', '同一时期只保留一位正式伴侣档案，记录彼此的人生、共同经历与独立生活。']] as const).map(([id, name, intro]) =>
                  <label key={id} className="creation-mode-choice"><span><input type="radio" name="relationship-mode"
                    checked={(form.relationshipMode ?? 'harem') === id}
                    onChange={() => change({ relationshipMode: id,
                      ...(id === 'harem' && form.companions && { companions: selectOpeningPartner(companions) }) })} /> {name}</span>
                    <small>{intro}</small></label>)}
                <small className="muted">建档后不能切换情感模式。</small>
              </fieldset>
              <fieldset className="creation-gender creation-difficulty">
                <legend>剧情难度</legend>
                <div className="creation-options" role="radiogroup" aria-label="剧情难度">
                  {STORY_DIFFICULTIES.map((item) => (
                    <label key={item.id} className="creation-choice">
                      <input type="radio" name="creation-difficulty" value={item.id} checked={item.id === difficulty}
                        onChange={() => change({ pendingDifficulty: { selected: item.id, basedOn: savedDifficulty } })} />{item.name}
                    </label>
                  ))}
                </div>
                <p className="creation-difficulty-text" aria-live="polite">{STORY_DIFFICULTIES.find((item) => item.id === difficulty)?.text}</p>
                <p className="muted creation-difficulty-hint">所有存档共用这一档，确认创建时写入设置；之后可以在「设置 → 提示词」随时修改。</p>
              </fieldset>
              <CreationSystemPicker config={form.systemConfig} disabled={busy} idea={form.systemIdea ?? ''} onIdea={systemIdea => change({ systemIdea })}
                completion={statuses.system} onComplete={() => void generate('system')}
                onChange={systemConfig => {
                  const next = { ...form };
                  if (systemConfig?.templateId !== form.systemConfig?.templateId) delete next.systemIdea;
                  if (systemConfig) next.systemConfig = systemConfig;
                  else delete next.systemConfig;
                  onChange(next);
                }} />
            </div>
          )}
          {form.step === creationStep.city && (
            <div className="city-stage">
              <CityScope form={form} onChange={next => { setError(''); onChange(next); }} />
              {international ? <Suspense fallback={<p role="status">正在打开全球城市目录…</p>}>
                <InternationalOpening key={form.saveId} check={zoneCheck} form={form} mobile={mobile} introField={cityIntroField}
                  onChange={next => { setError(''); onChange(next); }}/>
              </Suspense> : <section>
                {mobile&&<p className="muted">选择起点，不限制未来的目的地。</p>}
                <CityCards form={form} mobile={mobile} onPick={city => change({ city, cityConfirmed: true })} />
                <CityDetail form={form} mobile={mobile}
                  onCustomCity={picked => {
                    const official = officialCityForCode(picked.code);
                    if (official) {
                      // 从自定义选择切到官方城市：与确认文案一致，清掉旧的自定义城市和介绍。
                      const next = { ...form, city: official, cityConfirmed: true, cityIntro: '' };
                      delete next.customCity;
                      onChange(next);
                      return;
                    }
                    const same = form.customCity?.id === picked.id;
                    change({ city: 'custom', cityConfirmed: true, customCity: { id: picked.id, name: picked.name, region: cnCityRegion(picked) }, cityIntro: same ? form.cityIntro : '' });
                  }}
                  introField={cityIntroField} />
              </section>}
              {form.playMode === 'adventure' && (
                <section aria-label="世界观" className="creation-worldview">
                  <fieldset className="creation-mode"><legend>初始世界规模</legend>
                    <p>填写首次建城的目标数量。留空由 AI 自主决定。</p>
                    <div className="creation-scale-fields">{scaleKeys.map(key => {
                      return <label key={key}>{scaleLabels[key]}
                        <input type="number" step="any" value={form.initialScale?.[key] ?? ''} placeholder="AI 自主决定"
                          onChange={event => {
                            const scale = { ...form.initialScale };
                            if (event.target.value === '') delete scale[key];
                            else scale[key] = event.target.valueAsNumber;
                            change({ initialScale: scale });
                          }}/>
                      </label>;
                    })}</div>
                    <p>核心 NPC 统计城市特殊人物，创角同伴与普通生活人物单列。初始世界事件统计有非主角行动者的城市主事件，任务、子事件和日常记录单列。</p>
                    {Object.values(form.initialScale ?? {}).reduce<number>((sum, n) => sum + (n ?? 0), 0) >= 20 &&
                      <p role="status">较大规模的首次建城可能需要更多生成时间和 Token。</p>}
                  </fieldset>
                  <fieldset className="creation-mode"><legend>城市世界观 · {creationCityName(form)}</legend>
                    {completionField('worldview','城市世界观',form.cityWorldview ?? '', value => change({ cityWorldview: value }), 12,
                      {placeholder:'写下一句构思或完整设定，也可以让 AI 起草或扩写。'})}
                    <button type="button" disabled={Boolean(statuses.worldview && 'pending' in statuses.worldview)}
                      onClick={() => void generate('worldview',true)}>重新生成城市世界观</button>
                    <button type="button" onClick={() => change({ cityWorldview: '' })}>清空重写</button>
                    <p>原稿和目标数量供首次变量初始化参考。游玩模式在创建存档时确定。</p>
                  </fieldset>
                </section>
              )}
            </div>
          )}
          {form.step === creationStep.protagonist && (mobile ? (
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
          {form.step === creationStep.protagonist && (
            <section className="background-box">
              {completionField('background','人物背景（可选）',form.background,
                value => change({ background: value }),mobile ? 5 : 4,{
                  showLabel:true,placeholder:'家庭、工作经历、个人秘密……也可以留白。切换城市不会改写这里的内容。',
                })}
              <fieldset className="form-grid">
                <legend>开局所属势力（可选）</legend>
                <label>势力名称<input value={form.openingFaction?.name ?? ''}
                  onChange={e => change({ openingFaction: { name: e.target.value, position: form.openingFaction?.position ?? '' } })} /></label>
                <label>在其中的身份<input value={form.openingFaction?.position ?? ''}
                  onChange={e => change({ openingFaction: { name: form.openingFaction?.name ?? '', position: e.target.value } })} /></label>
              </fieldset>
              <button type="button" className="text-button" onClick={() => move(nextStep)}>
                跳过背景，继续
              </button>
            </section>
          )}
          {form.step === creationStep.profession && (mobile ? (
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
          {form.step === creationStep.profession && <TalentPicker value={form.talentId} form={form} onChange={chooseTalent} timeoutSeconds={timeoutSeconds} />}
          {form.step === creationStep.companion && (
            <div className="creation-companions">
              <p className="muted">可跳过，也可创建最多三名同伴。同伴会以特殊 NPC 身份保存。</p>
              {(form.relationshipMode === 'pureLove' || form.haremGenderPreference) && <CompanionPreference form={form}
                onChange={haremGenderPreference => { setError(''); change({ haremGenderPreference }); }} />}
              {companions.map((row, index) => <CompanionEditor key={row.id} row={row} index={index} mobile={mobile} form={form}
                briefField={completionField('companion', '同伴梗概', row.brief ?? '', brief => changeCompanion(row.id, { brief }), 3,
                  { showLabel: true, placeholder: '例如：青梅竹马，开修车铺的，嘴硬心软', companionId: row.id })}
                onChange={patch => changeCompanion(row.id, patch)}
                onSelect={enabled => {
                  setError('');
                  change({ companions: selectOpeningPartner(companions, enabled ? row.id : undefined) });
                }}
                onRemove={() => { setError(''); change({ companions: companions.filter(other => other.id !== row.id) }); }} />)}
              <div className="creation-companion-actions">
                <button type="button" disabled={companions.length >= maxInitialCompanions} onClick={() => {
                  const oldDraft = !form.companions && !form.hasCompanion;
                  change({ companions: [...companions, newCompanionDraft(
                    oldDraft ? form.companion : blankCompanion(), oldDraft ? form.companionBrief : undefined, oldDraft,
                  )] });
                }}>新增同伴</button>
                <small>{companions.length} / {maxInitialCompanions}</small>
                {!companions.length && <button type="button" className="text-button"
                  onClick={() => move(creationStep.confirm)}>跳过同伴，继续</button>}
              </div>
            </div>
          )}
          {form.step === creationStep.confirm && (
            <>
              {mobile&&<FullCreationTicket form={form} stub={<div className={`creation-ticket-stub ${tear.torn?'torn':''}`} {...tear.handlers} style={tear.drag?{transform:`translateY(${tear.drag*.6}px) rotate(${-tear.drag/12}deg)`}:undefined} aria-disabled={busy||reviewBlocked}><span>确认并创建存档<small>↓ 按住票根往下撕 · 生成可能产生费用</small></span><i aria-hidden="true"/></div>}/>}
              <CreationReview form={form} difficulty={difficulty} mobile={mobile} onEdit={step => move(step, true)}
                check={zoneCheck} onRestoreZone={timeZone => {
                  const city = form.customCity;
                  if (city && 'geography' in city)
                    change({ customCity: { ...city, geography: { ...city.geography, timeZone } } });
                }}
                onBirthdayChange={birthDate => change({ person: editCreationBirthday(form, birthDate) })} />
              <section aria-label="开局准备">
                <h3>开局准备</h3>
                <p>{form.openingTimePending ? '开局时间待确认' : `初始游戏时间：${dateTime(creationClock(form) ?? form.worldClock)}`}</p>
                <p className="muted">
                  可以在开局偏好中指定故事年份、季节或日期；未指定时由 AI 在开局正文中根据剧情安排。请用明确年份，不以设备日期解释“今年”。首次正式结算后时间成为存档事实。资产、健康与天气等待开局确认，同伴关系倾向暂不作推断。
                </p>
                <label>
                  开局偏好（可选）
                  <textarea
                    value={form.openingPreference}
                    onChange={(e) => change({ openingPreference: e.target.value })}
                    rows={4}
                    placeholder="对故事起点的期待，将随开局草稿保存。"
                  />
                </label>
              </section>
              <p className="notice" id="opening-generation-notice">
                {form.playMode === 'adventure' ? '确认后创建存档并生成开局正文。按已启用的阶段完成初始化，生成可能产生费用。' :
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
          <span>{mobile?(form.step===creationStep.confirm?'生成可能产生费用':<>0{form.step} / 0{creationSteps.length}</>):<><b>0{form.step} / 0{creationSteps.length}</b>{form.step<creationStep.confirm?`下一步：${creationSteps[nextStep-1]}`:'确认后立档并自动开局'}</>}</span>
          <button className="primary" disabled={busy||tear.torn||reviewBlocked||(form.step === creationStep.city && zoneCheck.loading)} type="submit" aria-describedby={form.step === creationStep.confirm ? 'opening-generation-notice' : undefined}>
            {busy ? '正在保存…' : form.step === creationStep.confirm ? '确认并创建存档' : editingReview ? '返回确认' : '下一步 →'}
          </button>
        </footer>
      </form>
  );
  return (
    <main ref={main} data-tone="ink" data-international={international && form.step === creationStep.city || undefined} data-profession-view={mobile?(showPreset?'preset':'custom'):undefined}
      className={`creation-page${mobile?' mobile-creation':' desktop-creation'}`}
      style={{'--tint':mobile?(form.step>=creationStep.city?creationCityVisual(form).tint:'#c9a961'):tint} as CSSProperties}>
      {mobile ? <>
        <header className="creation-mobile-bar"><button type="button" disabled={busy} onClick={onExit}>‹ 首页</button><span><small>NEW LIFE</small>空白车票</span>{packs}{topControls}</header><MiniCreationTicket form={form} onPreview={()=>setPreview(true)}/>
        {heading}
        {stepNav}
        {faultNotice}
        {formElement}
      </> : <>
        <div className="creation-dossier-col">
          {heading}
          <CreationDossier form={form} busy={busy} />
        </div>
        <div className="creation-desk" data-tone="ink">
          <div className="creation-rail">
            {stepNav}
            {packs}
          </div>
          {faultNotice}
          {formElement}
        </div>
      </>}
      {mobile&&preview&&<Dialog title="车票预览" seal="票" className="creation-ticket-preview" mobileVariant="sheet" onClose={()=>setPreview(false)}><FullCreationTicket form={form} stub={<div className="creation-ticket-stub preview-only"><span>STATION 0{form.step} / 0{creationSteps.length}<small>填完第 {creationStep.confirm} 站即可撕票</small></span><i aria-hidden="true"/></div>}/></Dialog>}
      {confirmReset && <Dialog tone="paper" paperPalette eyebrow="CHARACTER CREATION" title="清空重填" className="creation-reset-dialog" small feedback="warn" mobileVariant="confirm"
        onClose={() => setConfirmReset(false)} closeLabel="关闭清空确认">
        <p>清空所有已填写的创角内容，回到第 1 步？</p>
        <div className="dialog-actions feedback-dialog-actions">
          <button type="button" onClick={() => setConfirmReset(false)}>取消</button>
          <button type="button" onClick={() => {
            if (onResetDraft?.()) cancelPending();
            setConfirmReset(false);
          }}>确认清空</button>
        </div>
      </Dialog>}
    </main>
  );
}
