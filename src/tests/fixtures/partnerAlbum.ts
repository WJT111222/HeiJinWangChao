import { emptyPureLove, type PartnerSegment } from '../../domain/pureLove/schema';
import { GameStateSchema } from '../../domain/state';
import { game, npc } from './game';

export type AlbumOptions = { empty?: boolean; diaryCount?: number; stale?: boolean; long?: boolean };

const diary = `\u3000\u3000今天把一条河接了回去。

\u3000\u3000说得有点大。其实只是图上的一条蓝线，从石门坎到旧轮渡那一段，摊在手心里，还没有小拇指长。断口在一道折痕上，纸已经脆得像秋天晒干的丝瓜络，镊子一碰，细细的毛边就竖起来了。上个星期我还嘴硬，说两个上午足够。今天是第六天。

\u3000\u3000早上许晴从隔壁拿来一只白瓷碟，里面泡着几片她从装订线底下找到的碎纸。她说，沈老师，你看这个是不是你找了半个月的那座桥。我一眼就看见了半个“渡”字。瓷碟搁在透光台上，蓝色的墨在水底晃，我拿着毛笔愣了好一会儿。

\u3000\u3000补纸要顺着原来的纹路走。我小时候看外婆给家里的被套打补丁，总是不明白，她为什么肯花一下午，从旧衣裳的背缝上拆一截布出来，颜色又对不上。今天我才发现，自己挑那一小块纸的时候，跟她坐在竹椅上举起一件旧褂子对着窗户看的样子大概差不多。

\u3000\u3000到了中午，纸背干得慢。我跟许晴去巷子口吃抄手，坐在门边那张矮桌旁边。她说想报明年春天的进修班，问我一个人去外地住半年，会不会很难熬。我告诉她头一个月千万别在宿舍里煮火锅，排风扇不好使，第二天穿什么上班都有一股花椒味。她笑得把醋倒进了我的碗里。

\u3000\u3000我没跟她说起当年头一个月，我每天下了班就绕着学校走，一直走到广播里开始报第二天的天气。操场边有两棵很高的梧桐，晚上风一来，树叶刮着窗纱，我老以为有人拿钥匙开门。后来我和楼下开裁缝铺的阿姨熟了，学会了用脚踩那架老缝纫机。那半年里我缝了三个枕头套，最后一个还挺像样的。走的时候，倒真有些舍不得了。

\u3000\u3000下午四点，终于能把那张图翻到正面。我站起来，退到离桌子两步远的地方看了一遍。河水从一座小小的石桥底下穿过去，拐了个弯，流出纸边。有个地方浅了一点，但我决定就留着。明早光好，再拍一张照片给老师。

\u3000\u3000回家时林舟已经煮好了面，林禾拿着两根筷子在桌上搭桥。我把那半个“渡”字的事讲给他们听，她问我，河接好了，船明天是不是就能开了？

\u3000\u3000我说那得先问问船长。她立刻钻到桌底下去找她的帽子。

\u3000\u3000等我洗完碗，枕头上已经摆了一张她给我画的船票。一面写了我的名字，背面有一只歪歪扭扭的猫。我问她猫也要买票吗，她很认真地说，猫是船长。

\u3000\u3000先把票夹进这里。明天记得带相机的电池。\n`;

const earlier = [
  '桂花味散得真快。昨天下班路过院门，还能闻见一点，今天就只剩满地细碎的黄。捡了几朵夹在书里。',
  '老师寄来一卷手工竹纸。拆开包裹的时候，许晴把办公室的风扇关了。我们俩屏着气，一直等纸边慢慢展平。',
  '林禾学会骑车了。我在后面气喘吁吁地追，她竟然还有空回头叫我放手。',
  '电话里听见外婆跟邻居商量腌菜。她嫌我切的萝卜条太粗，又问我哪天回去切给她看。',
  '久违的星期天，醒来已经十点。把小阳台洗了一遍，给薄荷换了个大盆。',
  '在江边等了半小时，雾总算散了。林舟指给我看对岸的旧钟楼，原来从这里也能看见。',
  '今天带第一次来馆里的孩子们学着折书页。临走有个孩子问，下次能不能带一本被弟弟撕坏的漫画来。',
];

const classProject = [
  '林舟在书桌前整理学生们交来的手绘地图。画得最细的一幅上，连江边的摆渡船都有名字。',
  '教室后门贴出一张大幅航道图。晚自习过后，还有几个学生留下来，找自己家以前住的那条巷子。',
  '林舟在教研组会上介绍了这个月的课程。校长记得码头上卖茶的小摊，答应让孩子们来采访他。',
  '他沿着江边走了一趟，在巷子口拍到了还没拆掉的旧路牌。',
  '隔壁班的班主任送来两本旧相册，扉页上写着一九八四年。',
  '林舟接到了展陈组的电话。老师们终于争取到了参观修复室的机会。',
  '渡船离岸前，林舟把旧钟楼的位置圈在了笔记本上。',
  '学生们在教室里排练起了讲解词。讲到江边的吊脚楼，台下的孩子们抢着举手。',
];

const morning = `教室的窗还开着。晨雾从江面爬上来，沿着操场的铁丝网，结成一排细细的水珠。周日的地方史兴趣班还没开始，林舟刚把上周收齐的作文本放上讲桌，门口便探进来一颗脑袋。

“林老师，老码头的名字，地图上怎么找不到了？”

问话的孩子抱着一张折了好几道的白纸，铅笔在上面画出两条交汇的江流。靠近岸边的地方，有一大片被橡皮擦得起了毛的空白。林舟认得那条路。小时候放了学，他常常沿着石阶跑下去，看最后一班船从江心转过一道弯。

他搬来一把椅子，让孩子把纸摊在身边的课桌上。窗外的广播还没有响，楼道里已经有了拖动桌椅的声音。有人在后排喊了一句，说自己家里就有一张老照片，照片上连等船的长凳都看得清清楚楚。

林舟想起沈知微昨天说过，馆里正在整理一批老航运图。他从抽屉里找出一张薄薄的描图纸，盖在那片空白上。

“先别擦了。”他说，“我们从你还记得的地方画起。”

孩子低下头，在河流的转弯处画了一棵树。过了一会儿，又在树旁添了个卖凉水的小摊。第一排的几个孩子围了过来，七嘴八舌地补充着。一个说，台阶底下有个卖油茶的婆婆。另一个说，不对，婆婆的摊子在上面，因为他每次喝完油茶，都是一口气跑下几十级台阶去追船的。

雾开始散了。远处传来一声很低的汽笛，隔着两栋教学楼，依然听得分明。`;

export function partnerAlbum({ empty = false, diaryCount = 8, stale = false, long = false }: AlbumOptions = {}) {
  const state = game();
  state.title = '江岸来信';
  state.relationshipMode = 'pureLove';
  state.haremGenderPreference = 'any';
  const love = emptyPureLove();
  state.pureLove = love;
  state.worldClock = '2026-11-08T09:00:00+08:00';
  state.weatherText = '晨雾渐散';
  state.environmentText = '窗外偶有汽笛声';
  state.locations.archive = { id: 'archive', parentId: 'chongqing', name: '江北档案馆',
    description: '临江的老楼，三层东面的修复室有一整排朝北的高窗。' };
  state.locations.school = { id: 'school', parentId: 'chongqing', name: '江岸小学' };
  state.protagonist.locationId = 'school';
  const partner = state.npc.partner = {
    ...npc('partner'), kind: 'special', name: long ? '古丽巴哈尔·阿不都热依木' : '沈知微', age: 31, gender: 'female',
    identity: long ? '江北档案馆地方文献与历史测绘图纸修复工作室纸质文物保护及数字化项目负责人' : '江北档案馆古籍修复师',
    appearance: '常将长发挽在脑后，右手食指上有一粒浅褐色的小痣。', temperament: '耐心细致，喜欢先听完再说话。',
    relationshipText: empty ? '一起筹办过地方史展览的朋友' : '大学旧识，重逢后成了彼此信任的爱人。',
    affinity: empty ? 42 : 86, affinityConfirmed: true, appearedInStory: true, phoneContact: { status: 'known' },
    onScene: false, locationId: 'archive', skills: ['古籍修复', '装帧'], healthText: '近来伏案较久，肩颈有些酸痛。',
    detailedBackground: '在江边长大，毕业后跟随馆里的老先生学习修复纸质档案。正在整理一批沿江航运旧图。',
    activeGoals: ['完成老航运图的修复记录，赶在周五前交给展陈组。', '替许晴核对进修班的报名材料。'],
    habits: ['每天下班前把毛笔一支支洗净晾好。'], longTermMemories: [], offscreenTaskIds: [],
    relationshipNetwork: [{ npcId: 'xu', name: '许晴', relationship: '同事', description: '两人搭档整理老码头口述史。' }],
  } satisfies (typeof state.npc)[string];
  state.npc.zhou = { ...npc('zhou'), name: '周闻', gender: 'male', age: 33, identity: '纪录片摄影师', onScene: false,
    relationshipText: '共同参与口述史项目的朋友', affinity: 36, appearedInStory: true, phoneContact: { status: 'known' } };
  state.npc.xu = { ...npc('xu'), name: '许晴', gender: 'female', age: 29, identity: '地方志编辑', onScene: false,
    relationshipText: '读书会的老朋友', affinity: 0, appearedInStory: true, phoneContact: { status: 'known' } };
  state.initialCompanionId = 'xu';
  state.contactNpcIds = ['partner', 'zhou', 'xu'];
  state.npc.he = { ...npc('he'), name: '林禾', gender: 'female', age: 7, identity: '小学生',
    locationId: 'school', relationshipText: empty ? '认识的学生' : '女儿', appearedInStory: true };

  // Each source is a settled turn. Diary prose remains independent of the public journal.
  function turn(at: string, reason: string, narrative = reason) {
    const revision = ++state.revision, turnId = 'river-' + revision;
    state.turnNumber++;
    state.journal.push({ revision, turnId, relatedActorRefs: [], scene: { worldClock: at, locationId: 'school' },
      story: { turnKind: revision === 1 ? 'opening' : 'regular', narrative, summary: reason, variableGuide: [] } });
    return { at, turnId, reason };
  }
  if (empty) {
    turn(state.worldClock, '学生们带来了老码头的故事。', morning.replace('沈知微', partner.name));
    return GameStateSchema.parse(state);
  }
  const ref = { npcId: partner.id, identityKey: partner.identityKey };
  const friend = { npcId: 'zhou', identityKey: state.npc.zhou.identityKey };
  const start = turn('2018-05-13T17:00:00+08:00', '毕业展散场后，两人约好从这个夏天开始认真交往。');
  const photo = turn('2018-09-30T16:30:00+08:00', '在学校后街的照相馆拍了一张双人照。');
  const part = turn('2019-06-18T20:00:00+08:00', '异地一年各自有了打算，在车站商量后决定分开。');
  love.segments.first = { ...ref, id: 'first', origin: 'story', status: 'ended',
    history: [{ ...start, status: 'dating' }, { ...part, status: 'ended', endedBy: 'breakup' }],
    innerThought: { ...photo, text: '下次回学校，想再去后街看看。' },
    timeline: [{ ...photo, id: 'portrait', text: photo.reason, occurredAt: photo.at }],
    keepsakes: [{ ...photo, id: 'print', name: '毕业时的黑白合影', obtainedAt: photo.at,
      description: '相纸背面写着两个人的名字，墨水已经洇开。', meaning: '那是他们第一次一起拍照。', status: '夹在旧相册里' }],
    promises: [{ id: 'letter', history: [{ ...photo, content: '离校以后，每个月互寄一封手写信。', status: 'pending' },
      { ...part, content: '告别以后不再互寄手写信。', status: 'expired' }] }],
    jointPlans: [{ id: 'trip', history: [{ ...part, content: '取消暑假去青岛的行程。', status: 'cancelled' }] }] };
  const film = turn('2020-05-19T16:30:00+08:00', '周闻来到学校，和孩子们一起看了刚剪完的短片。');
  const leave = turn('2021-03-12T08:00:00+08:00', '解除档案绑定');
  love.segments.second = { ...friend, id: 'second', origin: 'manual', status: 'ended',
    history: [{ ...film, status: 'unconfirmed', reason: '手动指定档案' }, { ...leave, status: 'ended', endedBy: 'unbound' }],
    timeline: [{ ...film, id: 'film', text: film.reason, occurredAt: film.at }], keepsakes: [], promises: [], jointPlans: [] };
  love.diaries.push(
    { ...ref, id: 'campus', segmentId: 'first', turnId: photo.turnId, at: photo.at, body: '后街那家照相馆快要搬走了。师傅多洗了一张相片，嘱咐我放在手提箱里，别折了角。' },
    { ...friend, id: 'camera', segmentId: 'second', turnId: film.turnId, at: film.at, body: '第一次在教室里放映。孩子们在银幕上认出了自己的外婆，整间教室忽然热闹起来。' },
  );

  const meet = turn('2021-09-10T20:00:00+08:00', '重逢后的第一个秋天，两人决定重新在一起。');
  const boat = turn('2021-10-01T19:20:00+08:00', '赶上了末班轮渡。船开到江心时，岸上的灯一排排亮起来，谁也没顾上拍照。');
  const ring = turn('2022-02-02T12:30:00+08:00', '在双方家人面前交换了戒指。');
  const married = turn('2022-05-20T10:30:00+08:00', '领完结婚证，两人绕道去吃了碗小面。');
  const home = turn('2022-08-11T16:30:00+08:00', '搬进江边的新家。厨房里没有碗，两个人拿搪瓷杯分着喝完了第一锅绿豆汤。');
  const family = turn('2023-07-03T15:30:00+08:00', '林禾正式成为家里的一员。三个人在阳台上种下了一株薄荷。');
  const display = turn('2023-12-09T14:00:00+08:00', '带林禾去看了老码头的照片展。她指着泛黄的照片，认出了常去买糖的小铺。');
  const segmentId = 'reunion';
  love.activeSegmentId = segmentId;
  const segment: PartnerSegment = {
    ...ref, id: segmentId, origin: 'story', status: 'married',
    history: [{ ...meet, status: 'dating' }, { ...ring, status: 'engaged' }, { ...married, status: 'married' }],
    timeline: [
      { ...meet, id: 'book', text: '在大学图书馆借阅同一本地方志，第一次知道彼此的名字。', occurredAt: null },
      { ...boat, id: 'boat', text: boat.reason, occurredAt: boat.at, correction: { ...home, reason: '搬家时找到船票，核对了过江的日期。' } },
      { ...home, id: 'home', text: home.reason, occurredAt: home.at },
      { ...family, id: 'mint', text: family.reason, occurredAt: family.at },
      { ...display, id: 'shop', text: display.reason, occurredAt: display.at },
    ],
    keepsakes: [
      { ...boat, id: 'ticket', name: '末班轮渡的两张船票', obtainedAt: boat.at, status: '保存中',
        description: '两张薄薄的淡绿色纸票，检票钳在右上角各留下半个月牙。',
        meaning: '重逢后第一次一起过江。船到对岸时，两个人不约而同地把票收进了书里。' },
      { ...home, id: 'cup', name: '蓝边搪瓷杯', obtainedAt: home.at, status: '杯口磕损，改作笔筒',
        description: '白底蓝边，底下还贴着搬家那天的旧标签。', meaning: '新家还没添置餐具时，两个人用它分过一碗汤。' },
    ],
    promises: [{ id: 'walk', history: [
      { ...home, content: '每周五晚饭后，一起到江边走走。', status: 'pending' },
      { ...family, content: '改到周日傍晚，带林禾一起散步。', status: 'renegotiated' },
    ] }, { id: 'exhibition', history: [
      { ...family, content: '在展览闭幕前，一起带林禾去看老码头的照片。', status: 'pending' },
      { ...display, content: '三个人一起看完了老码头的照片展。', status: 'fulfilled' },
    ] }],
    jointPlans: [{ id: 'interviews', history: [
      { ...display, content: '走访仍住在老街的船工，整理一册渡口口述史。', status: 'preparing' },
      { ...display, content: '已经联络到两位退休船工，等对方确认录音时间。', status: 'active' },
    ] }, { id: 'balcony', history: [{ ...family, content: '把阳台改成花房，暂时没找到合适的排水方案。', status: 'blocked' }] }],
    livingSituation: { ...family, text: '一家人住在江边的老房子里。平日轮流接林禾放学，周末常去外婆家吃饭。' },
  };
  love.segments[segmentId] = segment;
  state.npc.xing = { ...npc('xing'), name: '夏星', age: 5, onScene: false, relationshipText: '尚不熟悉' };
  const parent = { ...family, parentNpcId: partner.id, segmentId, protagonistParentage: 'confirmed' as const };
  love.children.push(
    { ...parent, childNpcId: 'he', childIdentityKey: state.npc.he.identityKey, visibility: 'player_known',
      kinship: 'adoptive', bornAt: '2019-04-12T10:20:00+08:00' },
    { ...parent, childNpcId: 'xing', childIdentityKey: state.npc.xing.identityKey, visibility: 'internal',
      kinship: 'other', reason: '未公开的亲属记录' },
  );

  // Leave the latest game turn free for a manual request.
  const latest = Date.parse('2026-11-07T21:30:00+08:00');
  const gap = Math.min(3 * 86400000, (latest - Date.parse(display.at)) / diaryCount);
  for (let index = diaryCount - 1; index >= 0; index--) {
    const at = new Date(latest - index * gap).toISOString();
    const { turnId } = turn(at, classProject[index % classProject.length]);
    const body = index ? earlier[(index - 1) % earlier.length] : diary;
    love.diaries.push({ ...ref, segmentId, id: 'note-' + index, at, turnId, body });
  }
  // Previous entry arrived late. Reader navigation must follow game time.
  if (diaryCount > 1) love.diaries.push(...love.diaries.splice(-2, 1));

  const today = turn(state.worldClock, '学生们带来了老码头的故事。', morning.replace('沈知微', partner.name));
  const observation = { ...today, reason: '修复室的早班已经开始。' };
  segment.activity = { ...observation, startedAt: '2026-11-08T08:20:00+08:00', observedLocationId: 'archive',
    expectedEndAt: stale ? '2026-11-08T08:50:00+08:00' : '2026-11-08T11:30:00+08:00',
    text: '在透光台前检查刚接好的航运图，趁晨光柔和，给河道的几处接缝拍照留档。' };
  segment.innerThought = { ...observation,
    text: '昨天那道接缝，离远了看几乎找不出来，凑近还是有一道浅浅的白。老师以前说，修过的东西得让后来的人看得出哪里动过手。我当时总不服气，觉得手艺到了就该不留痕迹。\n\n现在想想，等我老了，接过这张图的人也许正好需要这道白线。等会儿把补纸的来路和浆糊的配比再写仔细些，省得人家猜。' };
  segment.longTermGoals = { ...observation, goals: [
    '把散落在老码头一带的航运图整理成册，让人能沿着旧图找回消失的渡口。',
    long ? '用三年时间走访沿江各地的古籍修复师，记录手工竹纸在不同温度、湿度与保存条件下的变化，并将这些经验编成面向年轻修复师的操作手册。' : '在馆里办一间面向孩子们的纸张修复教室。',
  ] };
  return GameStateSchema.parse(state);
}
