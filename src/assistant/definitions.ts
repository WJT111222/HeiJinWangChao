import { talentDefinitions } from '../domain/protagonist/talents';
import { RelationshipModeSchema } from '../domain/pureLove/schema';
import { stageCommands } from '../domain/stageCommands';
import { systemFlowTextOperations } from '../domain/systemFlow/protocol';
import { systemTemplateIds } from '../domain/systemFlow/schema';
import { createSystemConfig } from '../domain/systemFlow/templates';
import { worldRuleNames } from '../services/validation/worldDiagnostics';
import { domainRuleNames } from '../executors/variableText/aggregateDiagnostics';
import { textVariableCatalog } from '../executors/variableText/catalog';
import { registrations, type PresetRegistration } from '../presets/registrations';
import { promptManifest } from '../prompts/manifest';
import { followTargets, ProtocolSchema, routeDefaults, type ModelRoute } from '../services/ai/configuration';
import { AiError, aiErrorCodes, type AiErrorCode } from '../services/ai/errors';
import { commandCatalog } from '../services/validation/commandCatalog';
import { presets, protocolNames } from '../ui/settings/aiPresets';
import { stages } from '../ui/settings/modelStages';
import type { Knowledge } from './types';

// Build-time only. Project public metadata without calling a package loader or a preset script.
export function presetKnowledge(items: readonly PresetRegistration[]): Knowledge[] {
  return items.map(({ definition: { id, title, author, version }, console }) => ({
    domain: 'presets', id: `preset:${id}`, title, aliases: [id, author],
    summary: `${author} · ${version} · ${console ? `${console} 专用控制台` : '共用词条编辑器'}`,
    sources: [`src/presets/registrations.ts#registrations.${id}`],
    conditions: ['文学预设'], related: ['page:literary'],
  }));
}

function promptKnowledge(): Knowledge[] {
  return promptManifest.modules.map(module => {
    const { id, title, path, applicableStages, modes, activation, toggle, domain, templateId } = module;
    const inactive = activation === 'never';
    return {
      domain: 'prompts', id: `prompt:${id}`, title, aliases: [id, path],
      summary: [module.category, module.version, `${module.characters} 字符`, module.contentSha256,
        inactive ? '参考资料，不注入' : `顺序 ${module.orderGroup} / ${module.defaultOrder}`,
        ...module.placeholders].join(' · '),
      sources: [`prompts/manifest.json#${id}`, `prompts/${path}`, 'src/prompts/selection.ts#moduleActivation'],
      conditions: [activation, ...applicableStages, ...modes, ...[toggle, domain, templateId].filter((value): value is string => value != null)],
      related: ['page:promptmgr', ...applicableStages.map(stage => `route:${stage}`),
        ...(templateId ? [`system:${templateId}`] : [])],
      ...(inactive && { historical: true }),
    };
  });
}

const configuration = 'src/services/ai/configuration.ts';
const routeInfo = new Map(stages.map(stage => [stage[0], stage]));

function routeKnowledge(): Knowledge[] {
  const routes: ModelRoute[] = ['story', ...Object.keys(routeDefaults) as (keyof typeof routeDefaults)[]];
  return routes.map(route => {
    const [, label, hint, frequency] = routeInfo.get(route) ?? [route, route];
    const target = route === 'story' ? undefined : followTargets[routeDefaults[route]];
    return {
      domain: 'routes', id: `route:${route}`, title: `${label}模型`, aliases: [route, label],
      summary: [hint, frequency, target ? `默认跟随${routeInfo.get(target)?.[1] ?? target}，可独立分配` : '独立分配'].filter(Boolean).join(' · '),
      sources: [`${configuration}#${route === 'story' ? 'AiConfigSchema' : 'routeDefaults'}`, 'src/ui/settings/modelStages.ts#stages'],
      ...(route === 'entities' && { conditions: ['旧配置缺少此项时复制主角与现场的路由'] }),
      related: ['page:routing', ...(target ? [`route:${target}`] : [])],
    };
  });
}

// Query the same catalogs used for generation. Stage registration alone misses mode-specific
// text paths, while the legacy variables JSON catalog omits relationship and system operations.
function commandKnowledge(): Knowledge[] {
  const text = RelationshipModeSchema.options.flatMap(relationship =>
    (['opening', 'regular'] as const).map(mode => ({
      relationship, mode, entries: textVariableCatalog(mode, undefined, relationship).entries,
    })));
  const world = RelationshipModeSchema.options.map(relationship => ({
    relationship, ...commandCatalog('world', true, true, true, relationship === 'harem'),
  }));
  // Switch one condition at a time across both relationship catalogs.
  const available = (history = true, letters = true, moments = true) =>
    new Set(world.flatMap(({ relationship }) => commandCatalog('world', history, letters, moments, relationship === 'harem').commandTypes));
  const noHistory = available(false);
  const noLetters = available(true, false);
  const noMoments = available(true, true, false);
  const phases = Object.entries(stageCommands);
  return [...new Set(Object.values(stageCommands).flat())].map(type => {
    const conditions = phases.filter(([, commands]) => commands.some(item => item === type)).map(([phase]) => phase);
    const sources = ['src/domain/stageCommands.ts#stageCommands'];
    const paths = new Set<string>();
    const descriptions: string[] = [];
    if (type === 'ApplyHaremChanges') {
      conditions.push('主角与现场可登记、退出及调整地位，妊娠和子女沿用人物阶段职责');
      descriptions.push('set harem.changes 为正式入口。兼容 push harem.members 登记；set npc[id].statusValue 只更新现役成员');
    }
    for (const { entries, relationship, mode } of text) {
      const selected = entries.filter(entry => entry.commandType === type);
      if (selected.length) conditions.push(`${relationship} / ${mode}`);
      for (const { operation, path } of selected) paths.add(`${operation} ${path}`);
    }
    if (paths.size) sources.push('src/executors/variableText/catalog.ts#textVariableCatalog');
    for (const [path, command] of Object.entries(systemFlowTextOperations)) {
      if (command !== type) continue;
      paths.add(`set system.${path}`);
      sources.push('src/domain/systemFlow/protocol.ts#systemFlowTextOperations', 'src/prompts/systemFlow.ts#systemFlowBlock');
      conditions.push('已绑定系统，按当前系统状态提供');
    }
    for (const { commandTypes, schema, relationship } of world) {
      const index = commandTypes.indexOf(type);
      if (index === -1) continue;
      conditions.push(`world / ${relationship}`);
      if (descriptions.length) continue;
      sources.push('src/services/validation/commandCatalog.ts#commandCatalog');
      descriptions.push(`场外命令字段 ${Object.keys(schema.oneOf[index].properties ?? {}).join('、')}`);
      if (!noHistory.has(type)) {
        conditions.push('历史记录目录启用，包括场外可在本批结案的情形');
        sources.push('src/prompts/historyCatalog.ts#historyCatalogReason');
      }
      if (!noLetters.has(type)) conditions.push('普通回合且非历史视角');
      if (!noMoments.has(type)) conditions.push('朋友圈启用且非历史视角');
    }
    return {
      domain: 'commands', id: `command:${type}`, title: type, aliases: [...paths],
      summary: [...paths, ...descriptions].join(' · ') || conditions.join(' · '), sources, conditions,
    };
  });
}

export const definitionKnowledge: Knowledge[] = [
  ...commandKnowledge(), ...promptKnowledge(), ...presetKnowledge(registrations), ...routeKnowledge(),
  ...ProtocolSchema.options.map(protocol => {
    const aliases = presets.filter(preset => preset.protocol === protocol).map(preset => preset.label);
    return {
      domain: 'protocols', id: `protocol:${protocol}`, title: protocolNames[protocol], aliases: [protocol, ...aliases],
      summary: `渠道协议 ${protocol} · ${aliases.join('、')}`,
      sources: [`${configuration}#ProtocolSchema`, 'src/ui/settings/aiPresets.ts#presets'], related: ['page:channels'],
    };
  }),
  ...aiErrorCodes.map(code => {
    const summary = new AiError(code as AiErrorCode).message;
    return {
      domain: 'errors', id: `error:${code}`, title: summary.split(/[，。；]/)[0], aliases: [code], summary,
      sources: [`src/services/ai/errors.ts#messages.${code}`], conditions: ['通用提示，具体原因需结合请求与失败阶段'],
    };
  }),
  ...Object.entries(worldRuleNames).map(([code, title]) => ({
    domain: 'errors', id: `worldRule:${code}`, title, aliases: [code], summary: '场外与网络诊断 · ' + title,
    sources: [`src/services/validation/worldDiagnostics.ts#worldRuleNames.${code}`],
    conditions: ['适用于场外与网络的 worldRule，需结合实际诊断信息'],
  })),
  ...Object.entries(domainRuleNames).map(([code, title]) => ({
    domain: 'errors', id: `rule:${code}`, title, aliases: [code], summary: '变量结算诊断 · ' + title,
    sources: [`src/executors/variableText/aggregateDiagnostics.ts#domainRuleNames.${code}`],
    conditions: ['以本次结算记录中的诊断和影响范围为准'],
  })),
  ...talentDefinitions.map(talent => ({
    domain: 'talents', id: `talent:${talent.id}`, title: talent.name, aliases: [talent.id, talent.mechanismName, talent.coreDomain],
    summary: [talent.mechanism, talent.longTermImpact, talent.boundary].join('\n'),
    sources: [`src/domain/protagonist/talents.ts#talentDefinitions.${talent.id}`],
  })),
  ...systemTemplateIds.map(id => {
    const { name, personality, restrictions } = createSystemConfig(id);
    return {
      domain: 'systems', id: `system:${id}`, title: name, aliases: [id], summary: [name, personality, restrictions].filter(Boolean).join('\n'),
      sources: ['src/domain/systemFlow/templates.ts#createSystemConfig', 'src/domain/systemFlow/schema.ts#systemTemplateIds'],
      conditions: ['已绑定相应系统模板'],
    };
  }),
];
