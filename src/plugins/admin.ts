import { recordHandlers } from '../records/handlers.ts';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '../runtime/contracts.ts';
import { createAdminApp } from '../admin/app.ts';
import { createDiagnostics } from '../debug.ts';

export const name='amadeus-admin';
export const inject=["amadeusBoard","amadeusConfig","amadeusAuth","amadeusTsp","amadeusTasks","amadeusShort","amadeusCatalog","amadeusProjects","amadeusRequirements","amadeusWriter","amadeusDatabase"];

/** @summary Publish the independently authenticated Dashboard handler. */
export async function apply(ctx:Context) {
  const records=recordHandlers(ctx);
  const app=await createAdminApp(ctx.amadeusConfig.adminPort,ctx.amadeusAuth,{
    zone:ctx.amadeusConfig.memoryTimeZone,tsp:ctx.amadeusTsp,tasks:ctx.amadeusTasks,short:ctx.amadeusShort,catalog:ctx.amadeusCatalog,records,
  },createDiagnostics(ctx));
  ctx.provide('amadeusAdmin',{fetch:(request:Request)=>app.fetch(request)});
}
