import { GameTimeSchema } from '../../domain/common';
import { AiError, manualRetryOnly } from '../ai/errors';
import type { ParsedVariableCommand } from '../../parsers/variableText';

export class InvalidClockCandidate extends AiError {
  constructor(readonly source: string, readonly statement: ParsedVariableCommand, index: number, readonly unique: boolean) {
    super('time_data', undefined, { commandIndex: index, fieldPath: 'worldClock', variableStep: 'mapping' });
    manualRetryOnly.add(this); // Only the bounded single-field repair may retry this failure.
  }

  replace(time: string) {
    const { start, end } = this.statement.source;
    return this.source.slice(0, start.offset) + 'set worldClock = ' + JSON.stringify(time) + this.source.slice(end.offset);
  }
}

/** SQL-style date separator with an explicit original zone. No timezone or time guessing. */
export function normalizeClockCandidate(command: ParsedVariableCommand) {
  if (typeof command.value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:/u.test(command.value)) return;
  const iso = command.value.replace(' ', 'T');
  if (GameTimeSchema.safeParse(iso).success) command.value = iso;
}
