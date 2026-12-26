import { homedir } from 'node:os'
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'

export interface Config {
  url: string
  credential: string
  graceSeconds: number
  directory: string
}

export const Config = z.object({
  url: z.string().default('http://127.0.0.1:3182'),
  credential: z.string().default('AGENT_MEMO_KEY'),
  graceSeconds: z.number().step(1).min(1).max(86400).default(60),
  directory: z.string().default(join(homedir(), '.dsh', 'agent-memo')),
})
