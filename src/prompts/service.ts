import { readFile } from 'node:fs/promises';
import { packageRoot } from '../runtime/paths.ts';
import { z } from 'zod';
import { debug } from '../debug.ts';
import type { DebugLog } from '../debug.ts';
import { catalogSchema, skillCatalog, getSkill, getSkillSchema } from './skill.ts';

export const taskPromptSchema = z.strictObject({ name: z.literal('task_summary') });
export const getPromptSchema = z.union([taskPromptSchema, getSkillSchema, catalogSchema.extend({ name: z.literal('skill_catalog') })]);
type GetPrompt = z.infer<typeof getPromptSchema>;

// The reserved task_summary name cannot match a kebab-case skill name.
export async function getPrompt(input: GetPrompt, log: DebugLog = debug) {
  const { name } = input;
  if ('names' in input) return { name, prompt: await skillCatalog(input) };
  if (name !== 'task_summary') return { name, prompt: await getSkill({ name }) };
  const prompt = await readFile(new URL('prompts/task_summary.md',packageRoot), 'utf8');
  if (!prompt.trim()) throw new Error('Memory prompt is empty.');
  log('prompt.read.complete', { name, bytes: Buffer.byteLength(prompt, 'utf8') });
  return { name, prompt };
}
