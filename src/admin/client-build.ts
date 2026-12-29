/** Public artifact contract; never contains host configuration, credentials or memory. */
export const pages = {
  '/short': { title:'短期记忆', description:'按日读取日记和原始经历。', entry:'../../plugins/short-memory/client/index.ts', id:'short' },
  '/board': { title:'看板', description:'拖动卡片或使用状态菜单调整工作进度。', entry:'../../plugins/board/client/index.ts', id:'board' },
  '/project': { title:'工程', description:'工程摘要、正文与关联任务。', entry:'../../plugins/project/client/index.ts', id:'project' },
  '/requirement': { title:'需求', description:'需求笔记、修订历史与关联任务。', entry:'../../plugins/requirement/client/index.ts', id:'requirement' },
  '/task': { title:'任务', description:'任务摘要 · 查看、编辑与追溯。', entry:'../../plugins/task/client/index.ts', id:'task' },
  '/tsp': { title:'经历', description:'原子经历 · 筛选、分页、查看与编辑。', entry:'../../plugins/tsp/client/index.ts', id:'tsp' },
  '/debug': { title:'调试终端', description:'Local diagnostics · Read-only · Recent server events.', entry:'../../plugins/diagnostics/client/index.ts', id:'debug' },
} as const;
export type Page = keyof typeof pages;

// Vite owns these identities. Independent plugins resolve their original
// specifiers through the document's native import map.
export const runtimeEntries = {
  'react':'runtime/react.ts',
  'react-dom':'runtime/react-dom.ts',
  '@radix-ui/react-tooltip':'runtime/tooltip.ts',
  '@radix-ui/react-popover':'runtime/popover.ts',
  'react/jsx-runtime':'runtime/jsx.ts',
  'react-router':'runtime/router.ts',
  '@deepseek-ai/cordis':'runtime/cordis.ts',
  'zustand/vanilla':'runtime/zustand.ts',
} as const;
export type RuntimeImports = Record<keyof typeof runtimeEntries,string>;
export type ClientShell = { shell:string; shellCss:string[]; imports:RuntimeImports };
export type ClientBuild = ClientShell & { pages:Record<Page,string> };
export type ClientRelease = { build:ClientBuild; html:string };
export const clientReleaseFile = 'client-release.json';
export const shellBuildFile = 'client-shell.json';
export const pageBuildFile = (path:Page) => 'client-'+pages[path].id+'.json';
export const assetPath = /^\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?|ttf|png|svg|webp|ico|jpe?g|gif|avif|wasm)$/;
export const jsAsset = (path:unknown):path is string =>
  typeof path==='string' && assetPath.test(path) && path.endsWith('.js');

export function isClientShell(value:unknown):value is ClientShell {
  if(!value || typeof value!=='object') return false;
  const build=value as Partial<ClientShell>;
  return jsAsset(build.shell) && Array.isArray(build.shellCss) &&
    build.shellCss.every(path=>typeof path==='string' && assetPath.test(path) && path.endsWith('.css')) &&
    !!build.imports && typeof build.imports==='object' &&
    Object.keys(build.imports).length===Object.keys(runtimeEntries).length &&
    Object.keys(runtimeEntries).every(key=>jsAsset(build.imports?.[key as keyof RuntimeImports]));
}
export function isClientBuild(value:unknown):value is ClientBuild {
  if(!isClientShell(value)) return false;
  const build=value as Partial<ClientBuild>;
  return !!build.pages && typeof build.pages==='object' &&
    Object.keys(pages).every(path=>jsAsset(build.pages?.[path as Page]));
}

/** One completed HTML document and its entire compatible Client graph. */
export function isClientRelease(value:unknown):value is ClientRelease {
  if(!value || typeof value!=='object') return false;
  const {build,html}=value as Partial<ClientRelease>;
  return isClientBuild(build) && typeof html==='string' &&
    html.includes('<head>') && html.includes('<body>') && html.includes('<div id="root"></div>') &&
    html.includes('src="'+build.shell+'"') &&
    build.shellCss.every(path=>html.includes('href="'+path+'"'));
}
