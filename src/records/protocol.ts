import { z } from 'zod';

const id = z.uuidv4().toLowerCase();
const kind = z.enum(['project','requirement','task']);
const title = z.string().trim().min(1).max(120);
const prose = z.string().max(32000).refine(s => !!s.trim());
const target = z.strictObject({ kind, id });
const note = { title, content: prose };
const edit = { id, updatedAt: z.iso.datetime() };
export const searchSchema = z.strictObject({
  kind, query: z.string().trim().max(200), offset: z.int().min(0).max(1000000),
});
export const readSchema = target;
export const historySchema = z.strictObject({ id, offset: z.int().nonnegative() });
export const renameTaskSchema=z.strictObject({ kind:z.literal('task'), id, title, previous:z.string().nullable() });
export const saveSchema = z.union([
  z.strictObject({ kind:z.literal('project'), ...note, summary:prose }),
  z.strictObject({ kind:z.literal('project'), ...note, summary:prose, ...edit }),
  z.strictObject({ kind:z.literal('requirement'), ...note }),
  z.strictObject({ kind:z.literal('requirement'), ...note, ...edit, reason:z.string().trim().min(1).max(500) }),
  renameTaskSchema,
]);
export const linkSchema = z.strictObject({
  from:target, to:target, attach:z.boolean(),
}).refine(({from,to}) => from.kind === 'task' ? to.kind !== 'task'
  : from.kind === 'requirement' && to.kind === 'requirement' && from.id !== to.id);

export type Target = z.infer<typeof target>;
export type Kind = Target['kind'];
export type Save = z.infer<typeof saveSchema>;
export type Link = z.infer<typeof linkSchema>;
export type Search = z.infer<typeof searchSchema>;
export type Item = Target & { title:string|null; summary:string|null };
export type Detail = Item & { content:string; updatedAt:string; createdAt:string };
export type Revision = { title:string; content:string; reason:string; revisedAt:string };
