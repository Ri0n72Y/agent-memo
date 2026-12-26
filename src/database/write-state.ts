import type { Database } from './surreal.ts';
import { nextTurnId } from '../tsp/identity.ts';

/** @summary Own the mutation queue and Snowflake high-water mark for the lifetime of the writer plugin. */
export async function createWriteState(db: Database) {
  const latest = await db.rows('SELECT orderKey FROM tsp ORDER BY orderKey DESC LIMIT 1;');
  let last = latest.length ? BigInt((latest[0] as {orderKey:string}).orderKey) : 0n;
  const [floor]=await db.rows('SELECT high FROM memo_sequence:turn;') as {high:string}[];
  if(floor && BigInt(floor.high)>last) last=BigInt(floor.high);
  let revision=0;
  let pending: Promise<unknown> = Promise.resolve();
  function serialize<T>(work:()=>Promise<T>):Promise<T> {
    const result=pending.then(work).finally(()=>{ revision++; });
    pending=result.then(()=>undefined,()=>undefined);
    return result;
  }
  // Call only within serialize; reserve before any potentially uncertain write.
  function allocateTurnId() {
    last=nextTurnId(last);
    return last.toString();
  }
  return {serialize,allocateTurnId,revision:()=>revision};
}
export type WriteState=Awaited<ReturnType<typeof createWriteState>>;
