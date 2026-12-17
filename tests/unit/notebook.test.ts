import assert from 'node:assert/strict';
import test from 'node:test';
import { linkSchema, saveSchema } from '../../src/plugins/notebook/protocol.ts';
import { closesCycle } from '../../src/plugins/notebook/service.ts';

test('Note edits require their own evidence and reject external workflow fields', () => {
  const id='00000000-0000-4000-8000-000000000001';
  const edit={kind:'requirement',id,title:'A',content:'B',updatedAt:'2026-12-10T00:00:00.000Z'};
  assert.ok(!saveSchema.safeParse(edit).success);
  assert.ok(saveSchema.safeParse({...edit,reason:'scope changed'}).success);
  assert.ok(!saveSchema.safeParse({...edit,reason:'scope changed',status:'done'}).success);
  assert.ok(!saveSchema.safeParse({kind:'task',id,title:'A',previous:null,status:'done'}).success);
  const req={kind:'requirement',id};
  assert.ok(!linkSchema.safeParse({from:req,to:req,attach:true}).success);
});

test('Sub-requirements allow multiple parents but cannot lead back to an ancestor', () => {
  const edge=(sourceId:string,targetId:string)=>({sourceId,targetId,sourceKind:'requirement',targetKind:'requirement'} as const);
  const edges=[edge('a','b'),edge('b','c'),edge('d','b')];
  assert.equal(closesCycle(edges,'c','a'),true);
  assert.equal(closesCycle(edges,'c','d'),true);
  assert.equal(closesCycle(edges,'d','c'),false);
});
