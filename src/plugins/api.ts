import { createNotebookRoutes } from './notebook/routes.ts';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '../runtime/contracts.ts';
import { debugLog } from '../debug.ts';
import { createApp } from '../app.ts';

import { createMcp } from '../mcp/server.ts';

export const name='amadeus-api';
export const inject=["amadeusConfig","amadeusDatabase","amadeusTsp","amadeusTasks","amadeusShort","amadeusCatalog","amadeusNotebook"];

/** @summary Publish the authenticated Hono API handler. */
export function apply(ctx:Context) {
  const db=ctx.amadeusDatabase;
  const health=async()=>{await db.query('RETURN 1;');};
  const views={short:ctx.amadeusShort,catalog:ctx.amadeusCatalog};
  const app=createApp(ctx.amadeusTsp,ctx.amadeusTasks,ctx.amadeusConfig.key,debugLog(ctx),health,views);
  app.route('/notebook', createNotebookRoutes(ctx.amadeusNotebook));
  const mcp=createMcp({...views,tsp:ctx.amadeusTsp,tasks:ctx.amadeusTasks,notebook:ctx.amadeusNotebook,health});
  app.all('/mcp',c=>mcp(c.req.raw));
  ctx.provide('amadeusApi',{fetch:(request:Request)=>app.fetch(request)});
}
