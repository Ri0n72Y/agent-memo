import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Markdown references belong to an installed skill and load separately', async t => {
  const root = await mkdtemp(join(tmpdir(), 'memo-skills-'));
  const previous = process.env.SKILL_LIB_DIR;
  process.env.SKILL_LIB_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.SKILL_LIB_DIR;
    else process.env.SKILL_LIB_DIR = previous;
    await rm(root, { recursive: true });
  });
  const { installSkill, installSkillSchema, getSkillSchema, getSkill } = await import('../../src/prompts/skill.ts');
  const install = (args: unknown) => installSkill(installSkillSchema.parse(args));
  const main = '---\nname: demo\ndescription: Sample\n---\nSee [Guide](references/Guide.md).';
  const ref = { name: 'demo', reference: 'references/Guide.md' };
  await install({ content: main });
  await install({ ...ref, content: '# Guide' });
  await assert.rejects(install({ ...ref, content: 'replace' }), { status: 409 });
  assert.equal(await getSkill(getSkillSchema.parse(ref)), '# Guide');
  assert.equal(await getSkill({ name: 'demo' }), main);
  await assert.rejects(install({ ...ref, name: 'missing', content: 'x' }), { status: 404 });
  for (const reference of ['../evil.md', 'SKILL.md', 'x.sh', '/abs.md']) {
    assert.equal(installSkillSchema.safeParse({ ...ref, reference, content: 'x' }).success, false);
    assert.equal(getSkillSchema.safeParse({ ...ref, reference }).success, false);
  }
});
