import { workflowStages } from '../domain/workflowStages';
import { officialEditionSchema, officialResources } from '../domain/worldbook/mainWorldbook';
import { STORY_STYLE_IDS } from '../ui/settings/storyStyles';
import { z } from 'zod';
import source from '../../prompts/manifest.json';

const StageSchema = z.enum(['story', 'entities', 'variables', 'world', 'memory', 'theater']);
const ModeSchema = z.enum(['opening', 'regular']);
const ModuleSchema = z.strictObject({
  id: z.string().min(1),
  path: z.string().regex(/^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))[\p{L}\p{N}_./-]+\.(?:md|txt|json)$/u),
  title: z.string().min(1),
  kind: z.enum(['prompt', 'documentation', 'example', 'reference']),
  applicableStages: z.array(StageSchema),
  modes: z.array(ModeSchema),
  toggle: z.string().nullable(),
  domain: z.string().nullable(),
  characters: z.number().int().nonnegative(),
  version: z.string().min(1),
  messageRole: z.enum(['system', 'user', 'assistant']).nullable(),
  activation: z.enum([
    'always',
    'main-worldbook',
    'setting',
    'relevant-domain',
    'history-recording',
    'phone-moments',
    'phone-moment-actions',
    'memory-task',
    'protocol-compatibility',
    'adventure-mode',
    'pure-love-mode',
    'creation-action',
    'phone-action',
    'diary-action',
    'system-bound',
    'system-template',
    'system-shop-action',
    'never',
  ]),
  templateId: z.enum(['clown', 'red', 'doll']).optional(),
  permanent: z.boolean(),
  configurable: z.boolean(),
  defaultOrder: z.number().int().nonnegative(),
  orderGroup: z.enum([
    'identity',
    'worldbooks',
    'shared',
    'narrative_core',
    'writing',
    'stage',
    'creation',
    'output',
    'variable_group',
    'memory',
    'assistant_tail',
    'planning',
    'reference',
  ]),
  reorderable: z.boolean(),
  category: z.enum([
    'identity',
    'worldbook',
    'shared',
    'narrative_core',
    'writing',
    'stage',
    'creation',
    'output',
    'variable_group',
    'memory',
    'compatibility',
    'phone',
    'system_flow',
    'planning',
    'documentation',
    'example',
    'reference',
  ]),
  contentSha256: z.string().regex(/^[a-f0-9]{64}$/),
  placeholders: z.array(z.string().min(1)),
});
export type PromptModule = z.infer<typeof ModuleSchema>;

const actionCategories: Partial<Record<PromptModule['activation'], PromptModule['category']>> = {
  'creation-action': 'creation',
  'phone-action': 'phone',
  'system-shop-action': 'system_flow',
  'diary-action': 'shared',
};

export const PromptManifestSchema = z
  .strictObject({
    project: z.literal('黑金王朝'),
    version: z.string().min(1),
    authoredAt: z.string(),
    status: z.string().min(1),
    schemaVersion: z.literal(2),
    runtimeImplemented: z.literal(true),
    globalDefaults: z.strictObject({
      immediateMemoryTurns: z.number().int().positive(),
      minNarrativeChars: z.number().int().positive(),
      maxNarrativeChars: z.number().int().positive(),
      perspective: z.enum(['first', 'second', 'third']),
      style: z.enum(STORY_STYLE_IDS),
      noControl: z.boolean(),
      naturalProse: z.boolean(),
      actionOptions: z.boolean(),
      realWorld: z.boolean(),
      variableStageEnabled: z.boolean(),
      worldStageEnabled: z.boolean(),
      maxTotalAttemptsPerStage: z.number().int().positive(),
    }),
    tokenAccounting: z.strictObject({
      characters: z.literal('unicode-code-points'),
      tokens: z.literal('requires-model-tokenizer'),
      actualUsage: z.literal('requires-api-response'),
    }),
    ordering: z.strictObject({
      roleMeaning: z.literal('logical-default-not-an-actual-request'),
      lockedPrefix: z.tuple([
        z.literal('identity.fusheng'),
        z.literal('worldbooks.heijin.worldview'),
        z.literal('worldbooks.heijin.modern_underworld'),
      ]),
      adjustableGroups: z.tuple([z.literal('narrative_core'), z.literal('writing')]),
      overrideRule: z.string().min(1),
    }),
    futureExtensions: z.array(
      z.strictObject({
        id: z.string().min(1),
        status: z.literal('design-only'),
        note: z.string().min(1),
      }),
    ),
    contentGaps: z.array(
      z.strictObject({
        id: z.string().min(1),
        status: z.literal('not-completed'),
        note: z.string().min(1),
      }),
    ),
    modules: z.array(ModuleSchema).min(1),
  })
  .superRefine((manifest, ctx) => {
    const check = (ok: unknown, message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', message });
    };
    const modules = manifest.modules;
    const byId = new Map(modules.map((module) => [module.id, module]));
    check(byId.size === modules.length, '模块 ID 重复');
    check(
      new Set(modules.map((module) => module.path)).size === modules.length,
      '资源路径重复注册',
    );
    for (const module of modules) {
      check(
        new Set(module.applicableStages).size === module.applicableStages.length,
        `${module.id} 阶段重复`,
      );
      check(new Set(module.modes).size === module.modes.length, `${module.id} 模式重复`);
      check(
        module.permanent === (module.activation === 'always'),
        `${module.id} 常驻与加载策略不一致`,
      );
      check((module.activation === 'main-worldbook') === officialEditionSchema.options.some(edition => officialResources(edition).some(id => id === module.id)), '主世界书开关只适用于已登记的官方资源');
      if (module.activation === 'never') {
        check(
          !module.messageRole &&
            !module.applicableStages.length &&
            !module.modes.length &&
            !module.configurable &&
            !module.reorderable,
          `${module.id} 非注入项不能具备运行配置`,
        );
      } else if (actionCategories[module.activation]) {
        const creation = module.activation === 'creation-action';
        check(
          module.kind === 'prompt' && module.messageRole === 'system' &&
            module.category === actionCategories[module.activation] && module.orderGroup === (creation ? 'creation' : 'shared') &&
            !module.applicableStages.length && !module.modes.length &&
            !module.configurable && !module.reorderable,
          `${module.id} 操作提示词只能由对应入口直接加载`,
        );
      } else {
        check(
          module.kind === 'prompt' &&
            module.messageRole &&
            module.applicableStages.length &&
            module.modes.length,
          `${module.id} 运行作用域不完整`,
        );
      }
      if (module.activation === 'system-template')
        check(module.templateId && module.category === 'system_flow', module.id + ' 缺少所属系统模板');
      if (module.kind !== 'prompt')
        check(module.activation === 'never', `${module.id} 审核/参考资料不能注入`);
      if (module.activation === 'setting')
        check(module.toggle && module.configurable, `${module.id} 缺少既有设置条件`);
      if (module.activation === 'relevant-domain')
        check(module.domain && module.category === 'variable_group', `${module.id} 缺少变量域条件`);
      if (module.activation === 'memory-task')
        check(
          module.applicableStages.length === 1 && module.applicableStages[0] === 'memory',
          `${module.id} 记忆任务不能进入常规三阶段`,
        );
      if (['writing', 'narrative_core'].includes(module.category))
        check(module.applicableStages.join() === 'story', `${module.id} 小说规则只能进入正文阶段`);
      if (module.reorderable) {
        const core =
          module.orderGroup === 'narrative_core' &&
          module.defaultOrder >= 80 &&
          module.defaultOrder <= 82;
        const writing =
          module.orderGroup === 'writing' &&
          module.defaultOrder >= 224 &&
          module.defaultOrder <= 227;
        check(
          (core || writing) &&
            module.messageRole === 'system' &&
            module.applicableStages.length === 1 &&
            module.applicableStages[0] === 'story',
          `${module.id} 可调顺序越过固定边界`,
        );
      }
    }
    for (const stage of workflowStages) {
      for (const mode of ['opening', 'regular'] as const) {
        const main = modules.filter(
          (m) => m.category === 'stage' && m.applicableStages.includes(stage) && m.modes.includes(mode),
        );
        check(
          main.length === 1 && main[0].id === `stages.${mode}.${stage}`,
          `${stage}/${mode} 必须仅有对应主提示词`,
        );
      }
    }
    for (const edition of officialEditionSchema.options) {
      const locked = [manifest.ordering.lockedPrefix[0], ...officialResources(edition)];
      const prefix = locked.map((id) => byId.get(id));
      check(
        prefix.every(
          (m, index) =>
            !!m && (index === 0 ? m.permanent && !m.configurable : m.activation === 'main-worldbook' && m.configurable && m.applicableStages.join() === 'story,entities,variables,world') &&
            m.messageRole === 'system' &&
            !m.reorderable &&
            m.modes.length === 2,
        ),
        '身份与世界书的角色、适用阶段及顺序必须锁定',
      );
      check(
        prefix.every((m, i) => m?.defaultOrder === i * 10),
        '身份与双世界书顺序错误',
      );
      const first = modules
        .filter((m) => (m.permanent || locked.some(id => id === m.id)) && m.applicableStages.includes('story'))
        .sort((a, b) => a.defaultOrder - b.defaultOrder)
        .slice(0, 3)
        .map((m) => m.id);
      check(first.join() === locked.join(), '正文常驻前缀不能插入其他模块');
    }
    for (const id of [
      'identity.fusheng',
      'writing.nsfw',
      'writing.intimacy_boundaries',
      'writing.conflict_pacing',
      'writing.emotion_guard',
      'writing.action_feasibility',
    ]) {
      const module = byId.get(id);
      check(
        module?.permanent &&
          module.applicableStages.join() === 'story' &&
          module.modes.length === 2 &&
          module.toggle === null &&
          !module.configurable,
        `${id} 必须仅在两种正文模式常驻，无开关`,
      );
    }
    for (const [id, stage] of [
      ['shared.06_story_output', 'story'],
      ['shared.09_dialogue_labels', 'story'],
      ['shared.07_command_output', 'variables'],
      ['shared.08_world_output', 'world'],
    ] as const) {
      const module = byId.get(id);
      check(
        module?.permanent &&
          module.applicableStages.join() === stage &&
          module.category === 'output',
        `${id} 输出协议作用域错误`,
      );
    }
    check(byId.get('shared.00_world')?.activation === 'never', '旧世界底座不得重复注入');
    const cot = byId.get('compatibility.cot_format_ack');
    check(
      cot?.messageRole === 'assistant' &&
        cot.activation === 'protocol-compatibility' &&
        cot.applicableStages.join() === 'story' &&
        !cot.permanent &&
        cot.toggle === null &&
        !cot.configurable,
      'COT 仅用于正文完整 assistant 格式确认历史',
    );
    for (const mode of ['opening', 'regular'] as const) {
      const planning = byId.get(`planning.${mode}`);
      check(planning?.permanent && planning.applicableStages.join() === 'story' && planning.modes.join() === mode
        && planning.category === 'planning' && planning.messageRole === 'system' && planning.defaultOrder === 350
        && !planning.configurable && !planning.reorderable && planning.toggle === null, '叙事规划仅按回合模式互斥常驻');
    }
    for (const extension of manifest.futureExtensions)
      check(!byId.has(extension.id), '未来扩展不能注册成当前运行模块');
  });

// 只有元数据校验；不读取正文，不替换占位符，不产生 API 消息或“实际组装结果”。
export const promptManifest = PromptManifestSchema.parse(source);

export function editablePrompt(module: PromptModule) {
  return module.kind === 'prompt' && module.activation !== 'never';
}
