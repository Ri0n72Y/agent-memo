import type {BoardRead,Change,Board} from '../../plugins/board/protocol.ts';
import { useEffect, useState } from 'react';
import type { Catalog } from '../../database/catalog.ts';
import type { ShortMemoryService } from '../../short-memory/service.ts';
import type { StoredTurn, WriteTsp } from '../../tsp/protocol.ts';
import type { GetTaskSummary, TaskRead, EditTaskSummary } from '../../task-summary/protocol.ts';
import type { GetShortMemory, ListTurns, ListTasks } from '../../short-memory/protocol.ts';

type Result<T extends (...args: never[]) => unknown> = Awaited<ReturnType<T>>;
type RecordHandlers = import('../../records/handlers.ts').RecordHandlers;
type Routes = {
  '/memory/board':[BoardRead,Board];
  '/memory/board/status':[Change,{ok:true}];
  '/memory/days': [Parameters<ShortMemoryService['listDays']>[0], Result<ShortMemoryService['listDays']> & {projects:Result<Catalog['projectsForTasks']>}];
  '/memory/delete': [Parameters<RecordHandlers['remove']>[0],Result<RecordHandlers['remove']>];
  '/memory/search': [Parameters<RecordHandlers['search']>[0], Result<RecordHandlers['search']>];
  '/memory/read': [Parameters<RecordHandlers['read']>[0], Result<RecordHandlers['read']>];
  '/memory/history': [Parameters<RecordHandlers['history']>[0], Result<RecordHandlers['history']>];
  '/memory/save': [Parameters<RecordHandlers['save']>[0], Result<RecordHandlers['save']>];
  '/memory/link': [Parameters<RecordHandlers['link']>[0], Result<RecordHandlers['link']>];
  '/memory/tsp/list': [Partial<ListTurns>, Result<Catalog['listTurns']>];
  '/memory/tsp/filters': [Record<string,never>, Result<Catalog['turnFilters']>];
  '/tsp/get': [{ turnId: string }, { records: StoredTurn[] }];
  '/memory/tsp/edit': [Pick<StoredTurn,'turnId'|'updatedAt'> & {record:WriteTsp}, {turnId:string}];
  '/tsp/write': [WriteTsp, { ok: true; turnId: string }];
  '/memory/tasks/list': [Partial<ListTasks>, Result<Catalog['listTasks']> & {projects:Result<Catalog['projectsForTasks']>}];
  '/task/list': [Partial<ListTasks>, Result<Catalog['listTasks']>];
  '/task/get': [GetTaskSummary, TaskRead];
  '/memory/tasks/edit': [EditTaskSummary | Extract<import('../../records/protocol.ts').Save,{kind:'task'}>, { ok: true }];
  '/short-memory/get': [GetShortMemory & {format:'json'}, Extract<Result<ShortMemoryService['get']>,{format:'json'}>];
  '/diary/set': [{date:string;summary:string}, Result<ShortMemoryService['setDiary']>];
};

/** @summary Preserve explicit HTTP rejection separately from transport failure. */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status=status; }
}

/** @summary Known pre-write rejection codes from the existing memory routes. */
export function rejectedWrite(error: unknown) {
  return error instanceof HttpError && [400,401,403,413,422].includes(error.status);
}

/** @summary Call the existing authenticated same-origin memory operations. */
export async function post<K extends keyof Routes>(path: K, input: Routes[K][0], signal?: AbortSignal): Promise<Routes[K][1]> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error : 'HTTP ' + response.status;
    throw new HttpError(response.status,message);
  }
  return response.json();
}

export type ReadState<T> = { data?: T; error?: string; loading: boolean };

/** @summary Load a read-only resource; discard superseded or unmounted requests. */
export function useRead<T>(load: (signal: AbortSignal) => Promise<T>): ReadState<T> {
  const [state, setState] = useState<{ load: typeof load; result: ReadState<T> }>({ load, result: { loading: true } });
  useEffect(() => {
    const controller = new AbortController();
    setState({ load, result: { loading: true } });
    load(controller.signal).then(data => {
      if (!controller.signal.aborted) setState({ load, result: { data, loading: false } });
    }, error => {
      if (!controller.signal.aborted) setState({ load, result: { error: error instanceof Error ? error.message : '读取失败', loading: false } });
    });
    return () => controller.abort();
  }, [load]);
  return state.load === load ? state.result : { loading: true };
}
