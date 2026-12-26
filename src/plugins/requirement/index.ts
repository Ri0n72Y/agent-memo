import type { Context } from '@deepseek-ai/cordis';
import type {} from '../../runtime/contracts.ts';
import { createRequirements } from '../../database/requirements.ts';

export const name = 'amadeus-requirement';
export const inject = ['amadeusDatabase','amadeusWriter'];
export function apply(ctx:Context) {
  ctx.provide('amadeusRequirements', createRequirements(ctx.amadeusDatabase,ctx.amadeusWriter));
}
