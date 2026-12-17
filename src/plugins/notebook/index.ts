import type { Context } from '@deepseek-ai/cordis';
import type {} from '../../runtime/contracts.ts';
import { createNotebook } from './service.ts';

export const name = 'amadeus-notebook';
export const inject = ['amadeusDatabase','amadeusWriter'];
export function apply(ctx:Context) {
  ctx.provide('amadeusNotebook', createNotebook(ctx.amadeusDatabase,ctx.amadeusWriter));
}
