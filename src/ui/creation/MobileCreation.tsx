import { useEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { creationCityName, creationCompanions, creationStep, professionProfile } from './model';
import type { Creation } from './model';
import { selectedTalent } from '../../domain/protagonist/customTalent';
import { compactCityLabel } from '../home/cityVisual';
import { CreationGuilloche, creationCityVisual, ticketBand } from './CityChoice';

function ticketCompanions(form: Creation) {
  return creationCompanions(form).map(({ fields }, index) => fields.name.trim() || `同伴 ${index + 1}`).join('、');
}

export function MiniCreationTicket({form,onPreview}:{form:Creation;onPreview:()=>void}) {
 const profile=professionProfile(form),city=creationCityVisual(form),band=ticketBand[city.key],cityName=creationCityName(form)||'？',talent=selectedTalent(form);
 const companions = ticketCompanions(form);
 const longCity = form.step >= creationStep.city && city.key === 'custom' ? compactCityLabel(form.customCity) : undefined;
 return <button type="button" className="creation-mini-ticket" data-long-city={longCity} data-tone="paper" data-paper-palette="" onClick={onPreview} aria-label={longCity ? `展开完整车票预览，目的地 ${cityName}` : '展开完整车票预览'} style={{'--band':form.step >= creationStep.city?band:'var(--gold)'} as CSSProperties}>
  <span className="creation-color-strip"/><span className="mini-ticket-body"><span className="mini-route"><span><small>FROM</small><b title={form.person.name}>{form.person.name||'？'}</b></span><i aria-hidden="true"/><span><small>TO</small><b>{form.step >= creationStep.city?cityName:'？'}</b></span></span><span className="mini-info" title={`${form.person.age} · ${form.person.gender} · ${profile.name}${talent?` · 天赋 ${talent.name}`:''}`}>{form.person.age?`${form.person.age} 岁`:'年龄'} · {form.person.gender||'性别'} · {profile.name||'职业'}{talent?` · ${talent.name}`:''}</span>{companions && <span className="mini-companions">同伴 · {companions}</span>}</span>
  <span className="mini-station"><small>STATION</small><b>0{form.step}</b><span><i style={{width:`${100 * form.step / creationStep.confirm}%`}}/></span></span><span className="mini-expand" aria-hidden="true">展开 ›</span>
 </button>;
}
export function FullCreationTicket({form,stub}:{form:Creation;stub:ReactNode}) {
 const city=creationCityVisual(form),band=ticketBand[city.key],cityName=creationCityName(form)||'？',on=form.step >= creationStep.city,profile=professionProfile(form),talent=selectedTalent(form);
 const companions = ticketCompanions(form);
 return <article className="creation-full-ticket" data-long-city={on&&city.key==='custom'?compactCityLabel(form.customCity):undefined} data-tone="paper" data-paper-palette="" aria-label="人生车票" style={{'--band':on?band:'var(--gold)','--tint':on?city.tint:'var(--gold)'} as CSSProperties}>
  <div className="creation-ticket-paper"><div className="creation-ticket-band"><b>{on?cityName:'空白车票'}</b><small>{on?city.line.split(' · ')[1]:'NEW LIFE'}</small><span>NEW LIFE</span></div>
  <div className="creation-ticket-route"><span><small>FROM</small><b>{form.person.name||'？'}</b></span><i aria-hidden="true">单程</i><span><small>TO</small><b>{on?cityName:'？'}</b></span></div>
  <dl><div><dt>年龄</dt><dd>{form.person.age||'—'}</dd></div><div><dt>性别</dt><dd>{form.person.gender||'—'}</dd></div><div><dt>职业</dt><dd>{profile.name||'—'}</dd></div>{talent&&<div className="creation-ticket-talent"><dt>开局天赋</dt><dd>{talent.name} · {talent.mechanismName}</dd></div>}{companions && <div className="creation-ticket-companions"><dt>初始同伴</dt><dd>{companions}</dd></div>}</dl>
  <div className="creation-ticket-mid" aria-hidden="true"><CreationGuilloche city={city}/>{on&&<><span>{city.key==='custom'?city.meta:`${city.line.split(' · ')[1]} · ${city.meta}`}</span><b>{city.keywords}</b></>}<i>待开局<small>BOARDING</small></i></div></div>
  <div className="creation-ticket-perf" aria-hidden="true"/>{stub}
 </article>;
}
export function TemplateChips({label,value,options,onChange}:{label:string;value:string;options:readonly {name:string}[];onChange:(value:string)=>void}) {
 const ref=useRef<HTMLDivElement>(null);
 useEffect(()=>{const row=ref.current,on=row?.querySelector<HTMLElement>('[aria-checked=true]');if(row&&on)row.scrollTo({left:on.offsetLeft-(row.clientWidth-on.offsetWidth)/2,behavior:'instant'});},[value]);
 const items=[{name:'自由选择',value:'custom'},...options.map(o=>({name:o.name,value:o.name}))];
 return <div className="creation-template-chips" role="radiogroup" aria-label={label} ref={ref}>{items.map((option,i)=><button type="button" role="radio" aria-checked={value===option.value} tabIndex={value===option.value?0:-1} key={option.value} onClick={()=>onChange(option.value)} onKeyDown={event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?items.length-1:(i+(event.key==='ArrowLeft'?-1:1)+items.length)%items.length;onChange(items[next].value);ref.current?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();}}}>{option.name}</button>)}</div>;
}
export function CreationReviewCard({mobile,title,index,children}:{mobile:boolean;title:string;index:number;children:ReactNode}) {
 return mobile?<details className="card creation-review-fold" open={index===creationStep.playMode||index===creationStep.city||undefined}><summary><small>0{index}</small><b>{title}</b></summary>{children}</details>:<section className="card">{children}</section>;
}
