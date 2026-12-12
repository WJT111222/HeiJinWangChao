import { z } from 'zod';
import { DataError, IdSchema, requireData } from './common';
import { MomentText, MomentImageDescription, MomentCommentText, retainRecentMoments } from './phoneMoments';
import type { GameState } from './state';

const fields = { id: IdSchema };
const Publish = z.strictObject({ ...fields, kind: z.literal('publish'), text: MomentText, imageDescription: MomentImageDescription.optional() });
const Like = z.strictObject({ ...fields, kind: z.literal('like'), momentId: IdSchema, liked: z.boolean() });
const Comment = z.strictObject({ ...fields, kind: z.literal('comment'), momentId: IdSchema, text: MomentCommentText });
const Action = z.discriminatedUnion('kind', [Publish, Like, Comment]);
export type MomentAction = z.infer<typeof Action>;
const key = (row: MomentAction) => row.kind === 'like' ? 'like:' + row.momentId : row.id;
export const MomentPending = Action.array().refine(rows => new Set(rows.map(key)).size === rows.length);
export const MomentEdit = z.discriminatedUnion('kind', [Publish, Like, Comment,
  z.strictObject({ ...fields, kind: z.literal('remove') }),
  z.strictObject({ ...fields, kind: z.literal('delete') }),
]);
export type MomentEdit = z.infer<typeof MomentEdit>;

const queueLimit = 20;

export function mergeMomentActions(previous: readonly MomentAction[], newer: readonly MomentAction[]) {
  return [...new Map([...previous, ...newer].map(row => [key(row), row])).values()];
}

/** Undo can remove an NPC post from the active timeline. Preserve the player's
 * input for inspection/removal, but keep it out of the next request and commit. */
export function partitionMomentActions(state: GameState, rows: readonly MomentAction[]) {
  const targets = new Map((state.phone.moments ?? []).map(post => [post.id, post.playerComments?.length ?? 0]));
  for (const row of rows) if (row.kind === 'publish' && !targets.has(row.id)) targets.set(row.id, 0);
  const eligible: MomentAction[] = [], unavailable: MomentAction[] = [];
  for (const row of rows) {
    const count = row.kind === 'publish' ? 0 : targets.get(row.momentId);
    if (count === undefined || row.kind === 'comment' && count >= 30) unavailable.push(row);
    else {
      eligible.push(row);
      if (row.kind === 'comment') targets.set(row.momentId, count + 1);
    }
  }
  return { eligible, unavailable };
}

/** Report conflicts between edits to the committed feed and the player's existing queue. */
export function editedMomentConflicts(before: GameState, after: GameState, rows: readonly MomentAction[]) {
  const conflicts = new Map<MomentAction, DataError>();
  if (!rows.length) return [];
  const posts = new Map(after.phone.moments?.map(post => [post.id, post]));
  for (const row of rows) {
    if (row.kind === 'publish' && posts.has(row.id))
      conflicts.set(row, new DataError('MOMENT_CONFLICT',
        `正式动态与待结算发布使用同一动态 ID（${row.id}）。请更换手工记录的动态 ID，或先处理这条待结算发布。`));
    if (row.kind === 'comment' && posts.get(row.momentId)?.playerComments?.some(comment => comment.id === row.id))
      conflicts.set(row, new DataError('MOMENT_CONFLICT',
        `动态（${row.momentId}）的正式评论与待结算评论使用同一评论 ID（${row.id}）。请更换手工记录的评论 ID，或先处理这条待结算评论。`));
  }

  const previouslyEligible = new Set(partitionMomentActions(before, rows).eligible);
  const { eligible, unavailable } = partitionMomentActions(after, rows);
  for (const row of unavailable) {
    // A draft restored from history may already be waiting for a missing post.
    if (!previouslyEligible.has(row) || row.kind === 'publish' || conflicts.has(row)) continue;
    conflicts.set(row, posts.has(row.momentId)
      ? new DataError('MOMENT_CAPACITY',
        `修改会占满动态（${row.momentId}）的评论位，待结算评论无法提交。请留出评论位置，或先处理这条待结算评论。`)
      : new DataError('MOMENT_REFERENCE',
        `待结算朋友圈操作仍引用动态（${row.momentId}）。请在修改中保留该动态，或先在手机朋友圈处理相关操作。`));
  }

  // Ignore known duplicate publishes only in the projection, so independent conflicts can be reported together.
  const projectedIds = (state: GameState) => {
    const committed = new Set(state.phone.moments?.map(post => post.id));
    const applicable = rows.filter(row => row.kind !== 'publish' || !committed.has(row.id));
    return new Set(applyMomentActions(state, applicable).phone.moments?.map(post => post.id));
  };
  const projected = projectedIds(after);
  const displaced = eligible.flatMap(row => row.kind !== 'publish' && !conflicts.has(row) && !projected.has(row.momentId) ? [row] : []);
  if (displaced.length) {
    const prior = projectedIds(before);
    for (const row of displaced) if (!previouslyEligible.has(row) || prior.has(row.momentId))
      conflicts.set(row, new DataError('MOMENT_CAPACITY',
        `修改会使待结算操作引用的动态（${row.momentId}）超出朋友圈保留范围。请减少新增动态或保留该动态。也可先处理相关待结算操作。`));
  }
  return [...conflicts.values()];
}

export function editMomentActions(state: GameState, rows: readonly MomentAction[], edit: Exclude<MomentEdit, { kind: 'delete' }>) {
  if (edit.kind === 'remove') return rows.filter(row => row.id !== edit.id);
  const prior = rows.find(row => row.id === edit.id);
  const official = state.phone.moments ?? [];
  requireData(!prior || (prior.kind === edit.kind && ('momentId' in prior ? 'momentId' in edit && prior.momentId === edit.momentId : true)),
    'MOMENT_CONFLICT', '待结算操作已改变');
  if (edit.kind === 'publish') {
    requireData(!official.some(post => post.id === edit.id), 'MOMENT_CONFLICT', '该动态已经发布');
  } else {
    requireData(official.some(post => post.id === edit.momentId) || rows.some(row => row.kind === 'publish' && row.id === edit.momentId),
      'MOMENT_REFERENCE', '这条动态已不在当前时间线');
  }
  // Reverting a like to its committed value removes the queued effect.
  if (edit.kind === 'like' && edit.liked === (official.find(post => post.id === edit.momentId)?.playerLiked ?? false))
    return rows.filter(row => key(row) !== key(edit));
  if (edit.kind === 'comment')
    requireData(rows.filter(row => row.kind === 'comment' && row.momentId === edit.momentId && row.id !== edit.id).length
      + (official.find(post => post.id === edit.momentId)?.playerComments?.length ?? 0) < 30, 'MOMENT_CAPACITY', '这条动态最多保留 30 条主角评论');
  const next = mergeMomentActions(rows, [edit]);
  requireData(next.length <= queueLimit || next.length <= rows.length, 'MOMENT_CAPACITY', '请先结算当前操作，再继续添加');
  return next;
}

export function applyMomentActions(state: GameState, rows: readonly MomentAction[]): GameState {
  if (!rows.length) return state;
  rows = partitionMomentActions(state, rows).eligible;
  if (!rows.length) return state;
  const at = state.worldClock, phone = structuredClone(state.phone);
  const posts = phone.moments ??= [];
  for (const row of rows) if (row.kind === 'publish') {
    requireData(!posts.some(post => post.id === row.id), 'MOMENT_CONFLICT', '朋友圈动态身份已存在');
    posts.push({ id: row.id, author: { kind: 'protagonist', id: state.protagonist.id }, at,
      text: row.text, ...(row.imageDescription ? { imageDescription: row.imageDescription } : {}), npcLikes: [], npcComments: [] });
  }
  for (const row of rows) {
    if (row.kind === 'publish') continue;
    const post = posts.find(post => post.id === row.momentId);
    if (!post) continue;
    if (row.kind === 'like') post.playerLiked = row.liked;
    else {
      const comments = post.playerComments ??= [];
      if (!comments.some(comment => comment.id === row.id)) comments.push({ id: row.id, at, text: row.text });
    }
  }
  retainRecentMoments(phone);
  return { ...state, phone };
}
