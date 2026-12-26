import { defineConfig } from 'tsdown'

const packageId = 'dsh-agent-memo'

/** Emit the lazy CommonJS factory consumed by DSH's browser module loader. */
export default defineConfig({
  entry: 'dist/types/client/index.js',
  outDir: 'dist',
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  dts: false,
  clean: false,
  minify: false,
  sourcemap: true,
  deps: {
    neverBundle: ['react', 'react/jsx-runtime'],
    alwaysBundle: specifier => specifier !== 'react' && specifier !== 'react/jsx-runtime',
  },
  outputOptions: {
    entryFileNames: 'client.js',
    chunkFileNames: 'client.[name].js',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(packageId)}, factory: (require) => {`,
    footer: 'return module.exports; } });',
  },
})
