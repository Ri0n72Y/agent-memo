import { execFileSync } from 'node:child_process'
import { globSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '../..')
const plugin = join(root, 'plugins/dsh-agent-memo')
const out = join(root, 'dist/module-report')
const read = (file: string) => readFileSync(file, 'utf8')
const files = (cwd: string, pattern: string) =>
  globSync(pattern, { cwd }).map(p => p.replaceAll('\\', '/')).sort()

// Read the existing literal declarations without executing plugin entrypoints.
function graph(cwd: string, paths: string[], host: boolean) {
  const edges = new Set<string>()
  const ids = new Map<string,string>()
  function node(label: string) {
    if (!ids.has(label)) ids.set(label, 'm' + ids.size)
    return ids.get(label)
  }
  for (const path of paths) {
    const source = ts.createSourceFile(path, read(join(cwd,path)), ts.ScriptTarget.Latest)
    const name = path.replace(/\.tsx?$/, '')
    const deps: string[] = []
    let owner = name
    function visit(n: ts.Node) {
      if (host && ts.isVariableDeclaration(n) && n.name.getText(source) === 'inject') {
        if (!n.initializer || !ts.isArrayLiteralExpression(n.initializer)) throw Error('Unsupported inject in '+path)
        for (const item of n.initializer.elements) {
          if (!ts.isStringLiteral(item)) throw Error('Nonliteral dependency in '+path)
          deps.push(item.text)
        }
      }
      if (host && ts.isCallExpression(n)) {
        const [first, second] = n.arguments
        if (n.expression.getText(source) === 'ctx.provide' && first && ts.isStringLiteral(first)) owner = first.text
        if (n.expression.getText(source) === 'dispatch' && second && ts.isStringLiteral(second))
          edges.add(node(owner)+' -.-> '+node(second.text))
      }
      if (!host && ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly && ts.isStringLiteral(n.moduleSpecifier)) {
        const spec = n.moduleSpecifier.text
        if (spec.startsWith('.')) deps.push(posix.join(posix.dirname(path), spec.replace(/\.js$/, '')))
      }
      ts.forEachChild(n,visit)
    }
    visit(source)
    for (const dep of deps) edges.add(node(owner)+' --> '+node(dep))
  }
  return ['\x60\x60\x60mermaid','flowchart LR', ...Array.from(ids, ([label,id])=>id+'["'+label+'"]'), ...edges,'\x60\x60\x60'].join('\n')
}

function coverage(cwd: string, name: string, patterns: string[], tests: string[]) {
  if (!tests.length) throw Error('No tests found: '+name)
  const lcov = join(out,name+'.lcov')
  execFileSync(process.execPath, ['--test','--experimental-test-coverage',
    ...patterns.map(p=>'--test-coverage-include='+p),
    '--test-reporter=spec','--test-reporter-destination=stdout',
    '--test-reporter=lcov','--test-reporter-destination='+lcov,...tests], { cwd, stdio:'inherit' })
  const absent = new Set(files(cwd,'src/**/*.{ts,tsx}').filter(p=>!p.endsWith('.d.ts')))
  const rows = ['| 执行文件 | 行 | 分支 | 函数 |','|---|---:|---:|---:|']
  for (const record of read(lcov).split('end_of_record')) {
    const file = /^SF:(.+)/m.exec(record)?.[1]
    if (!file) continue
    const source = file.replaceAll('\\','/').replace(/^dist\/node\//,'').replace(/^lib\//,'src/').replace(/\.js$/,'.ts')
    absent.delete(source)
    const counts = Object.fromEntries([...record.matchAll(/^(L|BR|FN)(H|F):(\d+)/gm)].map(m=>[m[1]+m[2],Number(m[3])]))
    const rate = (kind:string) => counts[kind+'F'] ? (100*counts[kind+'H']/counts[kind+'F']).toFixed(1)+'%' : '—'
    rows.push('| '+file+' | '+rate('L')+' | '+rate('BR')+' | '+rate('FN')+' |')
  }
  if (rows.length===2) throw Error('No coverage records: '+name)
  if (absent.size) rows.push('', '未进入统计的源码（含浏览器组件及仅导出类型的文件）', '', ...Array.from(absent, p=>'- '+p))
  return rows.join('\n')
}

mkdirSync(out,{recursive:true})
const host = files(root,'src/plugins/**/*.ts').filter(p=>!p.includes('/client/'))
const sections = ['# Agent Memo · 模块关系','## Cordis','实线为 inject，虚线为 HTTP 动态分派。箭头指向依赖。',
  graph(root,host,true),'## DSH','相对路径静态导入，忽略 import type。动态注册和网络请求不在图内。',
  graph(plugin,files(plugin,'src/**/*.{ts,tsx}'),false)]
writeFileSync(join(out,'modules.md'),sections.join('\n\n')+'\n')

if (process.argv.includes('--coverage')) {
  for (const file of ['coverage.md','core.lcov','dsh.lcov']) rmSync(join(out,file),{force:true})
  const tests = files(root,'tests/{unit,integration}/*.test.ts').map(p=>'dist/node/'+p.replace(/\.ts$/,'.js'))
  const core = coverage(root,'core',['dist/node/src/**/*.js'],tests)
  const dsh = coverage(plugin,'dsh',['lib/**/*.js','src/client/**/*.ts'],files(plugin,'test/*.test.ts'))
  writeFileSync(join(out,'coverage.md'),['# 测试覆盖','仅统计 Node 实际加载且符合过滤条件的文件。未列出的模块无法推定覆盖率。— 表示无统计分母。','## Core',core,'## DSH',dsh].join('\n\n')+'\n')
}
console.log(out)
