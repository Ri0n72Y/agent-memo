import {Hono} from 'hono';
import { access, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import { pages, assetPath, clientReleaseFile, isClientRelease } from './client-build.ts';
export const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Mount after authentication. Only the debug-only app omits its time zone. */
export async function clientAssets(dist:URL,zone?:string){
  const app=new Hono();
  await access(new URL('assets/',dist));
  const readRelease=async()=>{
    const release:unknown=JSON.parse(await readFile(new URL(clientReleaseFile,dist),'utf8'));
    if(!isClientRelease(release)) throw new Error('Invalid completed Client release.');
    return release;
  };
  await readRelease();
  app.get('/client-plugins',async c=>c.json((await readRelease()).build));
  for (const route of zone ? [...Object.keys(pages), '/short'] : ['/', '/debug']) {
    app.get(route, async c => {
      // HTML, import map and initial page graph come from one immutable snapshot.
      const {html,build}=await readRelease();
      const map=JSON.stringify({imports:build.imports});
      // Authorize exactly this import map, not arbitrary inline scripts.
      const hash=createHash('sha256').update(map).digest('base64');
      c.header('Content-Security-Policy',csp.replace("script-src 'self'","script-src 'self' 'sha256-"+hash+"'"));
      const initial=encodeURIComponent(JSON.stringify(build));
      const page=html.replace('<head>','<head>\n<script type="importmap">'+map+'</script>')
        .replace('<div id="root"></div>','<div id="root" data-client-build="'+initial+'"></div>');
      return c.html(zone ? page.replace('<body>', '<body data-zone="'+encodeURIComponent(zone)+'">') : page.replace('<body>', '<body data-debug-only="true">'));
    });
  }
  app.get('/assets/:name', async (c, next) => {
    // Only hashed build products, never sourcemaps, nested paths or arbitrary files.
    if (!assetPath.test(c.req.path)) return c.notFound();
    await next();
    if (c.res.ok) c.header('Cache-Control', 'private, max-age=31536000, immutable');
  }, serveStatic({ root: fileURLToPath(dist) }));
  return app;
}
