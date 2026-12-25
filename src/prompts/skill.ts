import { readFile, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { FileError } from '../filesystem/types.ts';
import { packageRoot } from '../runtime/paths.ts';

export const getSkillSchema = z.strictObject({
  name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});

export async function getSkill({ name }: z.infer<typeof getSkillSchema>) {
  const file = fileURLToPath(new URL(`.agents/skills/${name}/SKILL.md`, packageRoot));
  try {
    // Keep the fixed entry point inside the local skill tree, including symlinks.
    if (await realpath(file) !== file) throw new FileError(403, 'Skill path must not contain symlinks.');
    return await readFile(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') {
      throw new FileError(404, `Skill "${name}" not found. Please update the corresponding skill description in your project instructions.`);
    }
    throw error;
  }
}
