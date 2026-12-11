/** Clinical handlers may enqueue mail, but a signing rollback must not send it. */
import { AsyncLocalStorage } from "node:async_hooks";
const pending = new AsyncLocalStorage<Array<() => void>>();
/** Queues a side effect (email, alert) to run only after the record write commits. */
export function afterRecordCommit(effect: () => void): void {
  const effects = pending.getStore();
  if (effects) effects.push(effect);
  else effect();
}
/** Runs a record write and then its queued side effects (dropped if the write fails). */
export async function withRecordCommitEffects<T>(write: () => Promise<T>): Promise<T> {
  const effects: Array<() => void> = [];
  const value = await pending.run(effects, write);
  for (const effect of effects) effect();
  return value;
}
