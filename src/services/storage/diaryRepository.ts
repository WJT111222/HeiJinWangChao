import { requireData } from '../../domain/common';
import { diaryPage, type DiaryQuery } from '../../domain/pureLove/diaryPage';
import { makeDiaryTask, retainedDiarySource, type DiaryTask } from '../../domain/pureLove/diaryTask';
import { GameStateSchema, type GameState } from '../../domain/state';
import { request, transaction } from './idb';
import { controlInstance, newSaveControl, readControl, writeControl, type SaveControl } from './turnUndo';

type ReadState = (raw: unknown, saveId: string) => GameState;
type TaskRef = Pick<DiaryTask, 'id' | 'attempt' | 'status' | 'npcId' | 'segmentId'>;

export class DiaryRepository {
  constructor(private readonly database: IDBDatabase, private readonly readState: ReadState) {}

  async status(expected: Pick<GameState, 'saveId' | 'createdAt' | 'revision' | 'npcManagementRevision'>,
    instance: string | null, query: DiaryQuery) {
    const { saveId, revision } = expected;
    return transaction(this.database, ['saves', 'saveControls'], 'readonly', async tx => {
      const control = await readControl(tx, saveId);
      const state = this.readState(await request(tx.objectStore('saves').get(saveId)), saveId);
      const love = state.pureLove;
      requireData(love && controlInstance(control) === instance && state.revision === revision &&
        state.createdAt === expected.createdAt && state.npcManagementRevision === expected.npcManagementRevision,
        'DIARY_CONFLICT', '存档已变化，请重新打开。');
      const turnId = state.journal.at(-1)?.turnId, segmentId = love.activeSegmentId;
      const jobs = control?.diaryJobs ?? [];
      const same = (row: { turnId: string; segmentId: string }) => row.turnId === turnId && row.segmentId === segmentId;
      const archived = love.diaries.some(same);
      // Never retain the frozen writing context in a view. Retry reopens the original ticket by id.
      const tasks = jobs.map(({ id, npcId, segmentId, attempt, at, status, error }) =>
        ({ id, npcId, segmentId, attempt, at, status, error }));
      return { revision, npcManagementRevision: state.npcManagementRevision,
        jobs: tasks, book: diaryPage(state, query), automatic: love.autoDiary !== false, archived,
        target: turnId && segmentId && !archived && !jobs.some(same) ? { turnId, segmentId } : undefined };
    });
  }

  async list(saveId: string, instance: string | null) {
    return transaction(this.database, ['saveControls'], 'readonly', async tx => {
      const control = await readControl(tx, saveId);
      return controlInstance(control) === instance ? control?.diaryJobs ?? [] : [];
    });
  }

  private update<T>(saveId: string, instance: string | null,
    work: (control: SaveControl, state: GameState, saves: IDBObjectStore) => Promise<T>) {
    return transaction(this.database, ['saves', 'saveControls'], 'readwrite', async tx => {
      const control = await readControl(tx, saveId) ?? newSaveControl(saveId);
      if (controlInstance(control) !== instance) return;
      const saves = tx.objectStore('saves');
      const raw: unknown = await request(saves.get(saveId));
      if (!raw) return;
      const state = this.readState(raw, saveId);
      if (state.relationshipMode !== 'pureLove' || !state.pureLove) return;
      const result = await work(control, state, saves);
      if (!control.diaryJobs?.length) delete control.diaryJobs;
      await writeControl(tx, control);
      return result;
    });
  }

  async setAutomatic(saveId: string, instance: string | null, enabled: boolean) {
    const saved = await this.update(saveId, instance, async (control, state, saves) => {
      state.pureLove!.autoDiary = enabled;
      if (!enabled) control.diaryJobs = control.diaryJobs?.filter(job => !job.automatic || job.status !== 'queued');
      await request(saves.put(GameStateSchema.parse(state)));
      return true;
    });
    requireData(saved, 'DIARY_CONFLICT', '存档已变化，请重新打开。');
  }

  manual(saveId: string, instance: string | null, expected?: { turnId: string; segmentId: string }, diaryReferenceTurns?: number) {
    return this.update(saveId, instance, async (control, state) => {
      const love = state.pureLove!;
      const segment = love.activeSegmentId && love.segments[love.activeSegmentId];
      if (!segment || (expected && (expected.turnId !== state.journal.at(-1)?.turnId || expected.segmentId !== segment.id))) return;
      const task = makeDiaryTask(state, instance, control.diaryJobs ?? [], {
        npcId: segment.npcId, identityKey: segment.identityKey, segmentId: segment.id,
        reason: '按自己的意愿，记下此时的生活与心情。',
      }, false, diaryReferenceTurns);
      if (task) (control.diaryJobs ??= []).push(task);
      return task;
    });
  }

  // Compare the attempt as well as the job. A late response cannot win over a player's explicit retry.
  private matching<T>(task: TaskRef & Pick<DiaryTask, 'saveId' | 'instance'>,
    work: (job: DiaryTask, state: GameState, saves: IDBObjectStore) => Promise<T>) {
    return this.update(task.saveId, task.instance, async (control, state, saves) => {
      const jobs = control.diaryJobs;
      const job = jobs?.find(row => row.id === task.id);
      if (!jobs || !job || job.saveId !== state.saveId || job.instance !== task.instance ||
          job.segmentId !== task.segmentId || job.npcId !== task.npcId ||
          job.status !== task.status || job.attempt !== task.attempt) return;
      if (!retainedDiarySource(state, job) || state.pureLove!.diaries.some(entry => entry.id === job.id ||
        (entry.turnId === job.turnId && entry.segmentId === job.segmentId))) {
        jobs.splice(jobs.indexOf(job), 1);
        return;
      }
      const result = await work(job, state, saves);
      if (result === true) jobs.splice(jobs.indexOf(job), 1);
      return result;
    });
  }

  // Consume only this failed attempt. No save write, scheduling or replacement request.
  async discardFailed(saveId: string, instance: string | null, task: TaskRef): Promise<boolean> {
    if (task.status !== 'failed') return false;
    return await this.matching({ ...task, saveId, instance }, async () => true) ?? false;
  }

  claim(task: DiaryTask) {
    return this.matching(task, async job => {
      job.status = 'running';
      job.attempt = crypto.randomUUID();
      delete job.error;
      return job;
    });
  }

  async fail(task: DiaryTask, message: string) {
    if (task.status !== 'running') return;
    await this.matching(task, async job => {
      job.status = 'failed';
      job.error = message;
    });
  }

  async complete(task: DiaryTask, body: string): Promise<boolean> {
    if (task.status !== 'running') return false;
    return await this.matching(task, async (job, state, saves) => {
      const { id, turnId, segmentId, npcId, identityKey, at } = job;
      state.pureLove!.diaries.push({ id, turnId, segmentId, npcId, identityKey, at, body });
      await request(saves.put(GameStateSchema.parse(state)));
      return true;
    }) ?? false;
  }
}
