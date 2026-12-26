import type { Context } from '@deepseek-ai/cordis';
import type {} from '../../runtime/contracts.ts';
import { createProjects } from '../../database/projects.ts';

export const name = 'amadeus-project';
export const inject = ['amadeusDatabase','amadeusWriter'];
export function apply(ctx:Context) {
  ctx.provide('amadeusProjects', createProjects(ctx.amadeusDatabase,ctx.amadeusWriter));
}
