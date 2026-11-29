// Usage: node scripts/compare-play-modes.mjs /path/to/clean/exploration-baseline
import { createServer } from 'vite';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import process from 'node:process';
import { log } from 'node:console';
import { comparisonFixture, fixedEntityCandidate, fixedSceneCandidate } from './variable-comparison-fixture.mjs';

const scenarios = ['ordinary','scene-closure','historical','opening','organizations','opening-organizations','phone-inbox','private-chat','group-chat'];
const blueprint = '沿江旧港的监管机构、物流企业和民间协会分别管理通行、运输和协商。';
async function measure(root, mode) {
  const server = await createServer({root,logLevel:'error',server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});
  try {
    const load = path => server.ssrLoadModule('/src/'+path+'.ts');
    const [{composePrompt},{defaultSettings},{selectWorldDomains},{selectVariableDomains},{projectTurn},{estimateTokens}] = await Promise.all(
      ['prompts/composer','ui/settings/model','prompts/worldDomains','prompts/variableDomains','domain/turnProjection','prompts/statistics'].map(load));
    const rows=[];
    for(const scenario of scenarios) {
      const {state,draft,scene}=await comparisonFixture(load,scenario);
      if(mode === 'adventure') state.playMode={kind:'adventure',cityWorldview:blueprint};
      if(mode === 'exploration') state.playMode={kind:'exploration'};
      for(const stage of ['story','entities','variables','world']) {
        if(stage==='variables') fixedEntityCandidate(draft);
        if(stage==='world') fixedSceneCandidate(draft,scene);
        const domains=stage==='world'?selectWorldDomains(projectTurn(state,draft),draft).domains:
          stage==='story'?[]:selectVariableDomains(state,draft,stage).domains;
        const {messages}=await composePrompt({stage,mode:draft.turnKind,state,draft,settings:defaultSettings(),userInput:draft.userInput,domains});
        const wire=JSON.stringify(messages), text=messages.map(m=>m.content).join('\n');
        if(wire.includes(blueprint) !== (mode==='adventure' && stage!=='story' && draft.turnKind==='opening'))
          throw Error('城市蓝图作用域错误 '+scenario+'/'+stage);
        rows.push({scenario,stage,sha256:createHash('sha256').update(wire).digest('hex'),
          characters:Array.from(text).length,estimatedTokens:estimateTokens(text).estimatedTokens});
      }
    }
    return rows;
  } finally {await server.close();}
}
const baseline=process.argv[2] && await measure(resolve(process.argv[2]),'legacy');
const exploration=await measure(resolve('.'),'exploration'), adventure=await measure(resolve('.'),'adventure');
if(baseline) for(const [i,row] of baseline.entries()) {
  if(row.sha256!==exploration[i].sha256) throw Error('探索模式出站消息与基线不同 '+row.scenario+'/'+row.stage);
}
log(JSON.stringify({baselineVerified:baseline?.length ?? 0,exploration,adventure},null,2));
