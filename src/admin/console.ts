// Standalone loopback Console. Connect only to a fixed local port (e.g. an SSH tunnel).
import {createServer,request} from 'node:http';
import {getRequestListener} from '@hono/node-server';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {clientAssets,csp} from './assets.ts';

const upstream=new URL(process.env.ADMIN_UPSTREAM??"");
const port=Number(process.env.ADMIN_PORT||3184);
if(upstream.protocol!=='http:'||upstream.hostname!=='127.0.0.1'||!upstream.port||
   upstream.username||upstream.password||!Number.isInteger(port)||port<=0||port===Number(upstream.port))
  throw Error('Specify distinct loopback ports for Console and admin API.');
const local='127.0.0.1:'+port;
const root=new URL('.',import.meta.url);
// Bind the upstream credential to this Console process and origin.
const secret=randomBytes(32);
const name='memo_console_'+port;
const sign=(value:string)=>createHmac('sha256',secret).update(local+'|'+value).digest('hex');
function credential(cookies=''){
  const token=cookies.split(/; */).find(c=>c.startsWith(name+'='))?.slice(name.length+1);
  if(!token||token.length<66)return '';
  const value=token.slice(65),mac=token.slice(0,64);
  if(!/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(Buffer.from(mac),Buffer.from(sign(value))))return '';
  return 'amadeus_admin='+value;
}
// Reuse the same authenticated SPA and asset implementation as the combined Host.
function listener(zone:string){
  return clientAssets(root,zone).then(app=>getRequestListener(app.fetch));
}
let assets:{zone:string;handle:ReturnType<typeof listener>}|undefined;
createServer(async(req,res)=>{
  const fail=(status:number)=>{res.writeHead(status);res.end()};
  const {headers:h,method,url}=req;
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Content-Security-Policy',csp);
  if(!method||!url||h.host!==local||!/^\/(?![\/\\])/.test(url)||!['GET','POST'].includes(method)||
    ((h.origin!==undefined||method==='POST')&&h.origin!=='http://'+local)||
    (h['sec-fetch-site']&&!['none','same-origin'].includes(h['sec-fetch-site'])))return fail(403);
  const path=url.split('?')[0];
  const headers:Record<string,string>={cookie:credential(h.cookie),origin:upstream.origin};
  if(method==='POST')headers['content-type']=h['content-type']||'application/json';
  if(method==='POST'||path==='/logs'||(path==='/'&&url.includes('?token='))){
    const proxy=request(upstream,{method,path:url,headers},response=>{
      const set=response.headers['set-cookie']?.[0];
      if(set){
        const value=set.match(/^amadeus_admin=([^;]+)/)?.[1];
        if(!value){response.resume();return fail(502)}
        response.headers['set-cookie']=[name+'='+sign(value)+'.'+value+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800'];
      }
      res.writeHead(response.statusCode??502,response.headers);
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
    if(typeof zone!=='string'||!zone)return fail(502);
    if(assets?.zone!==zone)assets={zone,handle:listener(zone)};
    const handle=await assets.handle;
    return await handle(req,res);
  }catch{assets=undefined;if(!res.headersSent)fail(502);else res.destroy()}
}).listen(port,'127.0.0.1');
