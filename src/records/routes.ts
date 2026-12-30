import {boardReadSchema,changeSchema} from '../plugins/board/protocol.ts';
import { deleteSchema } from '../database/delete.ts';
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { searchSchema, readSchema, historySchema, saveSchema, linkSchema } from './protocol.ts';
import type { RecordHandlers } from './handlers.ts';

/** Mount behind the caller's authentication and request limits. */
export function createRecordRoutes(notes: RecordHandlers) {
  const app = new Hono();
  app.post('/board',zValidator('json',boardReadSchema),async c=>c.json(await notes.board.query(c.req.valid('json'))));
  app.post('/board/status',zValidator('json',changeSchema),async c=>c.json(await notes.board.change(c.req.valid('json'))));
  app.post('/search', zValidator('json', searchSchema), async c => c.json(await notes.search(c.req.valid('json'))));
  app.post('/read', zValidator('json', readSchema), async c => c.json(await notes.read(c.req.valid('json'))));
  app.post('/history', zValidator('json', historySchema), async c => c.json(await notes.history(c.req.valid('json'))));
  app.post('/save', zValidator('json', saveSchema), async c => c.json(await notes.save(c.req.valid('json'))));
  app.post('/link', zValidator('json', linkSchema), async c => c.json(await notes.link(c.req.valid('json'))));
  app.post('/delete',zValidator('json',deleteSchema),async c=>c.json(await notes.remove(c.req.valid('json'))));
  return app;
}
