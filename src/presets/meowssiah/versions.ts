import { oracleId } from './definition';
import { oracle219Id } from '../meowssiah219/definition';

export const isOracleId = (id: string | undefined): boolean => id === oracleId || id === oracle219Id;
