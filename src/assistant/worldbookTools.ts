import { z } from 'zod';
import { activeOfficialIds, officialEditionSchema, officialIds, officialResources, type OfficialEdition } from '../domain/worldbook/mainWorldbook';
import { readPromptResource } from '../prompts/loader';
import { promptManifest } from '../prompts/manifest';
import { promptOverride, promptOverrides } from '../prompts/overrides';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { worldviewDigest } from '../services/worldbook/mainWorldview';
import { cleanText, protectData } from './privacy';
import type { ReadContext } from './readContext';
import { defineTool, unavailable, type AssistantTool, type ToolOutput } from './tools';
import { list, readBook } from './worldbook/assistantKnowledge';
import { conditions, excerpt, findEntries, matches, page } from './worldbook/entries';

const offset = z.int().nonnegative().optional();
const paging = { query: z.string().optional(), offset, limit: z.int().positive().optional() };
const detail = z.object({
  source: z.enum(['official', 'override', 'library']), bookId: z.string(), versionId: z.string().optional(), edition: officialEditionSchema.optional(),
  entryId: z.string().optional(), keyOffset: offset, ...paging,
});

type Library = Extract<Awaited<ReturnType<typeof WorldbookLibrary.openExisting>>, { ok: true }>['library'];
type Shelf = Extract<Awaited<ReturnType<Library['shelf']>>, { ok: true }>;

async function withShelf(ctx: ReadContext, signal: AbortSignal, read: (edition: OfficialEdition, shelf?: Shelf, library?: Library, failure?: string) => Promise<ToolOutput>) {
  signal.throwIfAborted();
  const game = ctx.scope && ctx.repository ? await ctx.game() : undefined;
  const binding = game && await ctx.repository!.readWorldbookBinding(game.state.saveId, game.instance ?? null, game.draft);
  const opened = await WorldbookLibrary.openExisting();
  const project = async (shelf?: Shelf, library?: Library, failure?: string) => {
    const frozen = binding?.frozen;
    const snapshot = frozen && library ? await library.readWorldview(game!.state.saveId, frozen.owner, frozen.generation)
      .then(async view => await worldviewDigest(view) === frozen.worldviewHash ? view : undefined).catch(() => undefined) : undefined;
    signal.throwIfAborted();
    const output = await read(binding?.edition ?? 'v2', shelf, library, failure);
    if (output.data && typeof output.data === 'object') output.data = { ...output.data,
      boundEdition: binding?.edition, saveRevision: game?.state.revision,
      ...(snapshot ? { frozenStory: {
        turnId: game?.draft?.turnId, edition: snapshot.edition ?? 'v2', slots: snapshot.slots,
        activeOfficialResources: activeOfficialIds(snapshot),
        overriddenResources: Object.keys(snapshot.officialOverrides ?? {}),
        replacementBooks: snapshot.books.map(({ bookId, versionId, contentHash }) => ({ bookId, versionId, contentHash })),
      } } : frozen ? { frozenStory: { unavailable: true } } : {}),
    };
    return protectData(output, ctx.secrets);
  };
  if (!opened.ok) return project(undefined, undefined, opened.message);
  try {
    signal.throwIfAborted();
    const shelf = await opened.library.shelf();
    signal.throwIfAborted();
    if (!shelf.ok) return await project(undefined, undefined, shelf.message);
    return await project(shelf, opened.library);
  } finally {
    opened.library.close();
  }
}

function result(title: string, excerpt: string, references: string[], data: unknown, historical = false): ToolOutput {
  return { evidence: { kind: 'live', layer: 'worldbook', title, excerpt, references, historical }, data };
}

const skippedOverride = '玩家覆盖为空白，组装时跳过正文';

function officialBooks(edition: OfficialEdition, shelf?: Shelf, overrides = promptOverrides()) {
  return officialResources(edition).map((bookId, i) => {
    const { title, version, path, applicableStages } = promptManifest.modules.find(module => module.id === bookId)!;
    const enabled = shelf && !shelf.selection.conflict ? shelf.selection.slots[i] === true : null;
    const override = promptOverride(bookId, overrides);
    const hasOverride = override !== undefined;
    // The slot stays selected, but compose() skips a blank override without restoring the original.
    const blankOverride = hasOverride && !override.trim();
    const bodyEnabled = blankOverride ? false : enabled;
    return {
      source: 'official' as const, bookId, slotId: officialIds[i], edition, title, officialVersion: version, path, applicableStages,
      enabled, hasOverride, blankOverride, bodyEnabled, activeSource: bodyEnabled ? (hasOverride ? 'override' : 'official') : null,
    };
  });
}

function status(enabled: boolean | null) {
  return enabled === null ? '启用状态未知' : enabled ? '已启用' : '未启用';
}

async function readOfficial(args: z.infer<typeof detail>, ctx: ReadContext, edition: OfficialEdition, shelf?: Shelf) {
  const overrides = promptOverrides();
  const requested = args.edition ?? edition;
  const book = officialBooks(requested, requested === edition ? shelf : undefined, overrides)
    .find(item => item.bookId === args.bookId || item.slotId === args.bookId);
  if (!book || args.entryId !== undefined || args.versionId !== undefined)
    return unavailable('内置主书按完整 bookId 读取当前资源，没有玩家书的版本或条目 ID。');
  const original = args.source === 'official';
  const content = original ? await readPromptResource(book.bookId) : promptOverride(book.bookId, overrides);
  if (content === undefined) return unavailable('这本内置主书没有玩家覆盖。');
  const { text, position } = excerpt(content, args, ctx.secrets);
  if (!text && position.offset) return unavailable('没有更多正文。');
  const enabled = original && book.hasOverride ? false : book.enabled;
  const label = original ? '官方原文 · ' + status(enabled) : '玩家覆盖 · 槽位' + status(enabled);
  return result(book.title + ' · ' + label, !original && book.blankOverride ? skippedOverride : text,
    [original ? 'prompts/' + book.path : 'override/' + book.bookId],
    { ...book, source: args.source, slotEnabled: book.enabled, enabled, bodyEnabled: book.blankOverride ? false : enabled, ...position });
}

export function worldbookTools(ctx: ReadContext): AssistantTool[] {
  return [
    defineTool(list, z.object({ bookId: z.string().optional(), ...paging }), (args, signal) =>
      withShelf(ctx, signal, async (edition, shelf, library, failure) => {
        const { bookId, query } = args;
        if (bookId !== undefined) {
          const book = shelf?.books.find(row => row.book.bookId === bookId);
          if (!book || !library) return unavailable(failure ?? '书架上没有这本玩家书。');
          const versions = await library.listVersions(bookId);
          if (!versions.ok) return unavailable(versions.message);
          const { items, ...position } = page(versions.versions.filter(v => matches(query, v.title, v.versionLabel, v.versionId)), args);
          if (!items.length) return unavailable('未找到对应的已保留版本。');
          const rows = items.map(({ title, versionId, versionLabel, entryCount, installedAt }) => ({
            title, versionId, versionLabel, entryCount, installedAt,
            historical: versionId !== book.book.latestVersionId, enabled: book.enabled && versionId === book.book.latestVersionId,
          }));
          return result(book.book.title + ' · 书库保留版本',
            rows.map(row => row.versionLabel + ' · ' + (row.historical ? '历史版本' : status(row.enabled))).join('、'),
            rows.map(row => bookId + '/' + row.versionId), { bookId, versions: rows, ...position });
        }

        const books = [
          ...officialBooks(edition, shelf),
          ...(shelf?.books ?? []).map(({ book, latest, enabled }) => ({
            source: 'library' as const, bookId: book.bookId, title: book.title, enabled, versionId: book.latestVersionId,
            versionCount: book.versionCount, entryCount: latest?.entryCount, purpose: book.purpose ?? 'ordinary',
            main: shelf?.selection.slots.includes(book.bookId),
          })),
        ].filter(book => matches(query, book.bookId, book.title, 'slotId' in book ? book.slotId : ''));
        const { items, ...position } = page(books, args);
        if (!items.length) return unavailable(failure ?? '未找到匹配的世界书。');
        const summary = items.map(book => book.title + ' · ' + status(book.enabled)
          + (book.source === 'official' && book.hasOverride ? '（' + (book.blankOverride ? skippedOverride : '有玩家覆盖') + '）' : ''));
        return result('本机世界书配置', [...summary, failure].filter(Boolean).join('\n'),
          items.map(book => book.source + '/' + book.bookId), {
            books: items, ...position, selection: shelf?.selection, preferences: shelf?.preferences, failure,
            scope: '主槽开关和书架为全局配置。true 为当前绑定版本的对应官方原文，字符串为玩家替换书 ID，null 为空槽。冻结来源单独列出，不能据此推断实际触发。',
          });
      })),
    defineTool(readBook, detail, (args, signal) =>
      withShelf(ctx, signal, async (edition, shelf, library, failure) => {
        if (args.source !== 'library') return readOfficial(args, ctx, edition, shelf);
        const { bookId, entryId } = args;
        const book = shelf?.books.find(row => row.book.bookId === bookId);
        if (!book || !library || !shelf) return unavailable(failure ?? '书架上没有这本玩家书。');
        const versionId = args.versionId ?? book.book.latestVersionId;
        const found = await library.getRelease(bookId, versionId);
        signal.throwIfAborted();
        if (!found.ok || !found.release) return unavailable('指定版本缺失或不可读取，无法用其他版本代替。');
        const { entries, metadata, source, versionLabel } = found.release;
        const historical = versionId !== book.book.latestVersionId;
        const enabled = book.enabled && !historical;
        const info = {
          source: args.source, bookId, versionId, versionLabel, format: source.format, enabled, historical,
          main: !historical && shelf.selection.slots.includes(bookId), purpose: metadata.purpose ?? 'ordinary',
          slotConflict: shelf.selection.conflict?.includes(bookId),
        };
        const title = metadata.title + ' · ' + (historical ? '历史版本' : status(enabled));
        const ref = 'library/' + bookId + '/' + versionId;
        if (entryId === undefined) {
          const directory = findEntries(entries, args, ctx.secrets);
          if (!directory.entries.length && (args.query || args.offset)) return unavailable('该版本没有匹配的条目或更多结果。');
          return result(title, directory.entries.map(entry => entry.comment || entry.entryId).join('、') || '空书',
            [ref], { ...info, ...directory }, historical);
        }

        const entry = entries.find(item => item.entryId === entryId);
        if (!entry) return unavailable('该版本未找到指定条目。');
        const { text, position } = excerpt(entry.content, args, ctx.secrets);
        if (!text && position.offset) return unavailable('没有更多条目正文。');
        const mode = entry.disabled ? '条目停用' : entry.constant ? '常驻' : '关键词';
        return result(title + ' · ' + entryId + ' · ' + mode, text || '（空正文）', [ref + '/' + entryId], {
          ...info, entryId, comment: cleanText(entry.comment, ctx.secrets).slice(0, 120), ...position,
          entryEnabled: enabled && !entry.disabled, conditions: conditions(entry, args.keyOffset ?? 0, ctx.secrets),
          currentPreferences: shelf.preferences,
          scope: '条目配置。null 匹配选项跟随全局。主槽启用的常驻条目直接作为主书资料。未执行扫描，未确认实际触发或发送。',
        }, historical);
      })),
  ];
}
