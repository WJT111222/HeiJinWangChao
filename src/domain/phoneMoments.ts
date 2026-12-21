import { z } from 'zod';
import { GameTimeSchema, IdSchema, IdsSchema, TextSchema, requireData } from './common';
import { isProtagonistOnly } from './systemFlow/publicity';
import type { GameState } from './state';

const momentLimit = 100;
const commentLimit = 30;
const likeLimit = 100;

export const MomentText = TextSchema.max(280);
export const MomentImageDescription = TextSchema.max(160);
export const MomentCommentText = TextSchema.max(140);

const post = z.strictObject({
  at: GameTimeSchema,
  text: MomentText,
  imageDescription: MomentImageDescription.optional(),
});
const reaction = { momentId: IdSchema, npcId: IdSchema, at: GameTimeSchema };
export const MomentPublishInput = post.extend({ momentId: IdSchema, npcId: IdSchema, related: z.boolean().optional() });
export const MomentLikeInput = z.strictObject(reaction);
export const MomentCommentInput = z.strictObject({ ...reaction, text: MomentCommentText, replyToCommentId: IdSchema.optional() });
const Comment = MomentCommentInput.omit({ momentId: true });
const FormerComment = Comment.omit({ npcId: true }).extend({ formerName: TextSchema });
const StoredComment = z.union([Comment, FormerComment]);
const PlayerComment = z.strictObject({ id: IdSchema, text: MomentCommentText, at: GameTimeSchema });
const Moment = post.extend({
  id: IdSchema,
  author: z.union([
    z.strictObject({ kind: z.enum(['npc', 'protagonist']), id: IdSchema }),
    z.strictObject({ kind: z.literal('formerNpc'), name: TextSchema }),
  ]),
  related: z.boolean().optional(),
  npcLikes: IdsSchema.max(likeLimit),
  npcComments: StoredComment.array().max(commentLimit),
  playerLiked: z.boolean().optional(),
  playerComments: PlayerComment.array().max(commentLimit).optional(),
});
export type PhoneMoment = z.infer<typeof Moment>;
export const MomentsSchema = Moment.array().max(momentLimit);

export const momentCommandTypes = ['PublishMoment', 'LikeMoment', 'CommentMoment'] as const;
type MomentCommandType = typeof momentCommandTypes[number];
export function isMomentCommand(type: unknown): type is MomentCommandType {
  return momentCommandTypes.some(command => command === type);
}
type MomentCommand =
  | ({ type: 'PublishMoment' } & z.infer<typeof MomentPublishInput>)
  | ({ type: 'LikeMoment' } & z.infer<typeof MomentLikeInput>)
  | ({ type: 'CommentMoment' } & z.infer<typeof MomentCommentInput>);

export function validMoments({ phone, npc, protagonist, worldClock }: Pick<GameState, 'phone' | 'npc' | 'protagonist' | 'worldClock'>) {
  const moments = phone.moments ?? [];
  return new Set(moments.map(post => post.id)).size === moments.length && moments.every(post =>
    (post.author.kind === 'formerNpc' || (post.author.kind === 'npc'
      ? Object.hasOwn(npc, post.author.id) && !isProtagonistOnly(npc[post.author.id]) : post.author.id === protagonist.id)) &&
    Date.parse(post.at) <= Date.parse(worldClock) &&
    post.npcLikes.every(id => Object.hasOwn(npc, id) && !isProtagonistOnly(npc[id])) &&
    (post.playerComments ?? []).every(row => Date.parse(row.at) >= Date.parse(post.at) && Date.parse(row.at) <= Date.parse(worldClock)) &&
    new Set(post.playerComments?.map(row => row.id)).size === (post.playerComments?.length ?? 0) &&
    post.npcComments.every(comment => (!('npcId' in comment) || Object.hasOwn(npc, comment.npcId) && !isProtagonistOnly(npc[comment.npcId])) &&
      Date.parse(comment.at) >= Date.parse(post.at) && Date.parse(comment.at) <= Date.parse(worldClock) &&
      (!comment.replyToCommentId || post.playerComments?.some(row => row.id === comment.replyToCommentId && Date.parse(row.at) <= Date.parse(comment.at)))),
  );
}

export function applyMomentCommand(state: GameState, command: MomentCommand, from: string) {
  const at = Date.parse(command.at);
  requireData(at >= Date.parse(from) && at <= Date.parse(state.worldClock), 'MOMENT_TIME', '朋友圈时间须在本回合内');
  requireData(Object.hasOwn(state.npc, command.npcId), 'MOMENT_NPC', '朋友圈人物不存在');
  requireData(!isProtagonistOnly(state.npc[command.npcId]),
    'MOMENT_CONTACT', '仅主角可见的人物不会出现于朋友圈');
  const moments = state.phone.moments ?? [];
  const target = moments.find(post => post.id === command.momentId);
  if (command.type === 'PublishMoment') {
    requireData(state.npc[command.npcId].phoneContact?.status === 'known', 'MOMENT_CONTACT', '朋友圈发布者须是联系方式有效的联系人');
    requireData(!target, 'MOMENT_DUPLICATE', '朋友圈动态 ID 已存在');
    const { momentId: id, npcId, text, imageDescription, related } = command;
    (state.phone.moments ??= []).push({
      id, author: { kind: 'npc', id: npcId }, at: command.at, text,
      ...(imageDescription === undefined ? {} : { imageDescription }),
      ...(related === undefined ? {} : { related }),
      npcLikes: [], npcComments: [],
    });
    return;
  }
  requireData(target, 'MOMENT_REFERENCE', '朋友圈互动引用的动态不存在');
  requireData(at >= Date.parse(target.at), 'MOMENT_TIME', '互动不可早于动态发布时间');
  if (command.type === 'LikeMoment') {
    if (target.npcLikes.includes(command.npcId)) return;
    requireData(target.npcLikes.length < likeLimit, 'MOMENT_CAPACITY', '朋友圈点赞数已达上限');
    target.npcLikes.push(command.npcId);
  } else {
    const reply = command.replyToCommentId && target.playerComments?.find(row => row.id === command.replyToCommentId);
    requireData(!command.replyToCommentId || reply, 'MOMENT_REFERENCE', '回复所引用的主角评论不存在');
    requireData(!reply || at >= Date.parse(reply.at), 'MOMENT_TIME', '回复不可早于主角评论');
    requireData(target.npcComments.length < commentLimit, 'MOMENT_CAPACITY', '朋友圈评论数已达上限');
    target.npcComments.push({ at: command.at, npcId: command.npcId, text: command.text, ...(command.replyToCommentId ? { replyToCommentId: command.replyToCommentId } : {}) });
  }
}

/** Trim once after applying the batch so old posts can still be referenced during this turn. */
export function retainRecentMoments(phone: GameState['phone']) {
  if (phone.moments && phone.moments.length > momentLimit)
    phone.moments = [...phone.moments].reverse().sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, momentLimit).reverse();
}
