import {z} from 'zod';
import {daySchema} from '../../short-memory/protocol.ts';

export const states=['todo','doing','done','maintenance'] as const;
const status=z.enum(states);
export const querySchema=z.strictObject({
  from:daySchema.optional(),to:daySchema.optional(),
  projectId:z.uuidv4().toLowerCase().optional(),
  status:z.array(status).min(1).max(4).optional(),
}).refine(q=>q.from && q.to ? q.from<=q.to : !q.from&&!q.to);
export const boardReadSchema=querySchema.or(z.strictObject({pool:z.literal(true)}));
export const changeSchema=z.strictObject({
  kind:z.enum(['task','requirement']),id:z.uuidv4().toLowerCase(),status:status.nullable(),
});
export type Query=z.infer<typeof querySchema>;
export type BoardRead=z.infer<typeof boardReadSchema>;
export type Change=z.infer<typeof changeSchema>;
export type Activity={turnId:string;summary:string};
export type Card=Change & {title:string|null;currentSummary:string|null;latest?:Activity;sourcePreview?:string};
export type Group={id:string;title:string;summary:string;items:Card[]};
export type Board={projects:Group[];unassigned:Card[];independent:Activity[]};
