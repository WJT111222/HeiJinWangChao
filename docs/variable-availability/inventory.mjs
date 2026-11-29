/* Run from the repository root with Node 24 and the lockfile's TypeScript. */
import fs from 'node:fs';
import { log } from 'node:console';
import path from 'node:path';
import ts from 'typescript';

const areas = [
  ['传输和请求依据', 'src/services/ai', /^(runtime|client|compat|responseContent|protocols|sse|snapshot|corsRelay|clockRepair)\.ts$/],
  ['执行权和阶段恢复', 'src/workflows', /^(stageGuard|stageRetry|turnCoordinator|automaticTurn|variableStage|worldStage)\.ts$/],
  ['候选封套及隔离', 'src/services/validation', /^(partialOutputs|commandEnvelope|updateIsolation|clockCandidate|aiOutputs|variableDiagnostics)\.ts$/],
  ['正文授权和领域投影', 'src/services/validation', /^(world.*|stageEntryHandoff|variableWork|turnCommit)\.ts$/],
  ['命令语法', 'src/parsers/variableText', /\.ts$/],
  ['命令编译与模拟', 'src/executors/variableText', /\.ts$/],
  ['实体与跨阶段权限', 'src/domain', /^(entityCandidate|entityDependencyError|sceneTransitions|stageCommands)\.ts$/],
  ['时钟与开局', 'src/domain', /^(timePreflight|openingTime|openingInitialization)\.ts$/],
  ['终态和领域命令', 'src/domain', /^(commands|variableCommands|state|drafts|turnProjection|turnCommit|common|phone|phoneChat|phoneGroup|phoneTopic|updateSettlement)\.ts$/],
  ...['events','npc','harem','history','protagonist','items','economy','organizations'].map(dir =>
    ['领域约束', 'src/domain/' + dir, /\.ts$/]),
  ['存档事务', 'src/services/storage', /^(saveRepository|idb)\.ts$/],
];
const repositoryMethods = new Set(['open','prepareWorldview','load','loadGame','commitTurn','saveDraft','loadDraft','bindTurnAction']);
// Schema calls delimit implicit validation. The exported Zod schema remains the
// authority for its individual field validators.
const guards = new Set(['requireData','requireStoryData','requireWorld','requireEventEntry','commandCheck','check',
  'failed','failure','addIssue','reject','refine','superRefine','parse','safeParse','assertEntityDependencies',
  'assertWorldEntityDependencies','assertTaskActors','checkSceneEventDependencies','requireOpeningSettlement']);
function enclosing(node) {
  for (let p=node.parent; p; p=p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText();
    if (ts.isVariableDeclaration(p) && p.name && p.initializer &&
        (ts.isArrowFunction(p.initializer) || ts.isCallExpression(p.initializer))) return p.name.getText();
  }
  return 'module';
}
function belongsToRun(node) {
  for (let p=node.parent; p; p=p.parent) {
    if (ts.isMethodDeclaration(p)) return repositoryMethods.has(p.name.getText());
  }
  return true; // Shared validation/transaction helpers outside the class.
}
const rows = [];
for (const [area, dir, include] of areas) {
  for (const entry of fs.readdirSync(dir).sort().filter(name => include.test(name))) {
    const file = path.posix.join(dir, entry);
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    function visit(node) {
      if (entry === 'saveRepository.ts' && !belongsToRun(node)) return;
      let kind;
      if (ts.isThrowStatement(node)) kind = 'throw';
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
        if (guards.has(name)) kind = name;
      }
      if (ts.isReturnStatement(node) && node.expression && /^(false|\{\s*ok:\s*false\b)/u.test(node.expression.getText()))
        kind = '否决返回';
      if (ts.isReturnStatement(node) && entry === 'commandEnvelope.ts' && !node.expression)
        kind = '命令区不可恢复';
      if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.parent)) {
        let declaration=node.parent.parent;
        if (ts.isAsExpression(declaration)) declaration=declaration.parent;
        if (ts.isVariableDeclaration(declaration) &&
            ['entityDependencyReasons','worldRuleNames','eventEntryReasonNames'].includes(declaration.name.getText()))
          kind = '公开原因枚举';
      }
      if (kind) {
        const {line,character}=sf.getLineAndCharacterOfPosition(node.getStart(sf));
        const excerpt=node.getText(sf).replace(/\s+/gu,' ');
        rows.push([area,file + ':' + (line+1) + ':' + (character+1),enclosing(node),kind,excerpt.length>220 ? excerpt.slice(0,219)+'…' : excerpt]);
      }
      ts.forEachChild(node,visit);
    }
    visit(sf);
  }
}
fs.writeFileSync('docs/variable-availability/refusal-sites.tsv',
  ['范围\t源码行列\t函数或绑定\t出口或委托\t表达式', ...rows.map(row=>row.join('\t'))].join('\n')+'\n');
log(rows.length + ' 个显式出口、校验委托及布尔否决位置');
