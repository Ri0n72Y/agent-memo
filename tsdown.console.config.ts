import {defineConfig} from 'tsdown';

// The copied Console directory must run with Node alone.
export default defineConfig({
  entry:{console:'src/admin/console.ts'},
  outDir:'dist/admin',clean:false,platform:'node',format:'esm',
  deps:{alwaysBundle:[/^hono(\/|$)/,/^@hono\//]},
  outputOptions:{entryFileNames:'console.mjs'},
});
