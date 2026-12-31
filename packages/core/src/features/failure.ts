import { BifoldError } from '../types/error'

/** `operation` tells the app which step failed. */
export type Failure<Operation extends string> = { error: BifoldError; operation: Operation }

/** The class name of a caught error, for logs. Never its message, which can hold private data. */
export const errorName = (thrown: unknown): string =>
  thrown instanceof Error ? thrown.constructor.name : typeof thrown
