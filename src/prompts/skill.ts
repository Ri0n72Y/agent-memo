import { link, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import axios from 'axios';
import { parse } from 'yaml';
import { z } from 'zod';
import { FileError } from '../filesystem/types.ts';
import { packageRoot } from '../runtime/paths.ts';

const root = resolve(process.env.SKILL_LIB_DIR || fileURLToPath(new URL('../skill-lib', packageRoot)));
const skillName = z.string().max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const getSkillSchema = z.strictObject({ name: skillName });
export const catalogSchema = z.strictObject({ names: z.array(skillName).min(1) });
export const installSkillSchema = z.strictObject({
  content: z.string().optional(),
  url: z.string().regex(/^https:\/\/raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/[\w./%-]+\/SKILL\.md$/).optional(),
}).refine(x => (x.content === undefined) !== (x.url === undefined));

function metadata(markdown: string) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n/.exec(markdown);
  if (match && markdown.slice(match[0].length).trim()) {
    try {
      const { name, description } = parse(match[1]!, { maxAliasCount: 0 });
      if (skillName.safeParse(name).success && typeof description === 'string' && description.trim()) {
        return { name: name as string, description: description.trim().replace(/\s+/g, ' ') };
      }
    } catch { /* Reject malformed front matter without logging its contents. */ }
  }
  throw new FileError(422, 'Expected SKILL.md with a valid name, description and body.');
}

export async function getSkill({ name }: z.infer<typeof getSkillSchema>) {
  const file = join(root, name, 'SKILL.md');
  try {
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

export async function skillCatalog({ names }: z.infer<typeof catalogSchema>) {
  const lines = ['## Skills', '', '### Available skills', ''];
  for (const name of new Set(names)) {
    const info = metadata(await getSkill({ name }));
    if (info.name !== name) throw new FileError(422, `Skill name does not match directory: ${name}`);
    lines.push(`- ${name}: ${info.description}`);
  }
  lines.push('', '### How to use skills', '',
    'When a skill is named or its description matches the task, call Amadeus Memo get_skill({"name":"<name>"}) and follow the returned Markdown. Reuse instructions already in context. If missing, ask the user to update the project instructions.');
  return lines.join('\n');
}

async function download(url: string) {
  try {
    const response = await axios.get<string>(url, {
      responseType: 'text', maxRedirects: 0, timeout: 15000, maxContentLength: 1024 * 1024,
    });
    return response.data;
  } catch {
    throw new FileError(422, 'Download failed. Supply the SKILL.md text as content instead.');
  }
}

export async function installSkill(input: z.infer<typeof installSkillSchema>) {
  const markdown = input.content ?? await download(input.url!);
  const { name } = metadata(markdown);
  const dir = join(root, name);
  await mkdir(root, { recursive: true });
  if (await realpath(root) !== root) throw new FileError(403, 'Invalid skill library path.');
  await mkdir(dir, { recursive: true });
  if (await realpath(dir) !== dir) throw new FileError(403, 'Invalid skill directory.');
  const temp = join(dir, randomUUID());
  try {
    await writeFile(temp, markdown, { flag: 'wx' });
    // Publish the complete file only if no local copy exists.
    await link(temp, join(dir, 'SKILL.md'));
    return { name };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new FileError(409, 'Skill already installed. Update the local file manually.');
    throw error;
  } finally {
    await rm(temp, { force: true });
  }
}
