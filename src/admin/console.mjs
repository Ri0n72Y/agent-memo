// Standalone loopback Console. Connect only to a fixed local port (e.g. an SSH tunnel).
import {createServer,request} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {isClientRelease,clientReleaseFile,assetPath,pages} from './client-build.ts';

const upstream=new URL(process.env.ADMIN_UPSTREAM);
const port=Number(process.env.ADMIN_PORT||3184);
if(upstream.protocol!=='http:'||upstream.hostname!=='127.0.0.1'||!upstream.port||
   upstream.username||upstream.password||!Number.isInteger(port)||port<=0||port===Number(upstream.port))
  throw Error('Specify distinct loopback ports for Console and admin API.');
const local='127.0.0.1:'+port;
const root=new URL('.',import.meta.url);
// Bind the upstream credential to this Console process and origin.
const secret=randomBytes(32);
const name='memo_console_'+port;
const sign=value=>createHmac('sha256',secret).update(local+'|'+value).digest('hex');
function credential(cookies=''){
  const token=cookies.split(/; */).find(c=>c.startsWith(name+'='))?.slice(name.length+1);
  if(!token||token.length<66)return '';
  const value=token.slice(65),mac=token.slice(0,64);
  if(!/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(Buffer.from(mac),Buffer.from(sign(value))))return '';
  return 'amadeus_admin='+value;
}
async function snapshot(){
  const release=JSON.parse(await readFile(new URL(clientReleaseFile,root),'utf8'));
  if(!isClientRelease(release))throw Error('Invalid Console release');
  const {build,html}=release;
  const map=JSON.stringify({imports:build.imports});
  const hash=createHash('sha256').update(map).digest('base64');
  const script='<script type="importmap">'+map+'</script>';
  const page=html.replace('<head>','<head>'+script).replace('<div id="root"></div>',
    '<div id="root" data-client-build="'+encodeURIComponent(JSON.stringify(build))+'"></div>');
  return {page,hash,build};
}
await snapshot();
const mime={js:'text/javascript',css:'text/css',woff2:'font/woff2',svg:'image/svg+xml',png:'image/png'};
createServer(async(req,res)=>{
  const fail=status=>{res.writeHead(status);res.end()};
  const {headers:h,method,url}=req;
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  if(h.host!==local||!/^\/(?![\/\\])/.test(url)||!['GET','POST'].includes(method)||
    ((h.origin!==undefined||method==='POST')&&h.origin!=='http://'+local)||
    (h['sec-fetch-site']&&!['none','same-origin'].includes(h['sec-fetch-site'])))return fail(403);
  const path=url.split('?')[0];
  const headers={cookie:credential(h.cookie),origin:upstream.origin};
  if(method==='POST')headers['content-type']=h['content-type']||'application/json';
  if(method==='POST'||path==='/logs'||(path==='/'&&url.includes('?token='))){
    const proxy=request(upstream,{method,path:url,headers},response=>{
      const set=response.headers['set-cookie']?.[0];
      if(set){
        const value=set.match(/^amadeus_admin=([^;]+)/)?.[1];
        if(!value){response.resume();return fail(502)}
        response.headers['set-cookie']=[name+'='+sign(value)+'.'+value+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800'];
      }
      res.writeHead(response.statusCode,response.headers);
      response.pipe(res);
    });
    proxy.on('error',()=>res.headersSent?res.destroy():fail(502));
    req.on('aborted',()=>proxy.destroy());
    req.pipe(proxy);
    return;
  }
  try{
    const session=await fetch(new URL('/session',upstream),{headers,redirect:'error'});
    if(!session.ok)return fail(session.status);
    const {zone}=await session.json();
    const {page,hash,build}=await snapshot();
    if(path==='/client-plugins'){
      res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(build));
    }
    if(assetPath.test(path)){
      const body=await readFile(new URL(path.slice(1),root));
      res.setHeader('Cache-Control','private, max-age=31536000, immutable');
      res.setHeader('Content-Type',mime[path.split('.').pop()]||'application/octet-stream');
      return res.end(body);
    }
    if(path!=='/short'&&!Object.hasOwn(pages,path))return fail(404);
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' 'sha256-"+hash+"'; style-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.end(page.replace('<body>','<body data-zone="'+encodeURIComponent(zone)+'">'));
  }catch{fail(502)}
}).listen(port,'127.0.0.1');
