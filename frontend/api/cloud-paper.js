// Same-origin authenticated owner gateway. Browser receives only an HttpOnly session cookie.
// Upstream must be a separately hosted, persistent cloud paper worker.
// Restore owner-only reporting without exposing virtual order submission or cancellation.
// Keep all trading mutations behind the separately reviewed paper execution boundary.
const allowed = Object.freeze({status: ['GET'], session: ['GET','POST','DELETE'], 'pin-login':['POST'], 'pin-enroll':['POST'], state: ['GET'], 'home-market': ['GET'], daybook: ['GET'], 'data-availability': ['GET'], 'market-replay': ['GET'], 'top-volume-history': ['GET'], 'nifty-opening': ['GET'], 'nse-eod-top': ['GET'], 'seven-strategies': ['GET'], 'seven-accounts': ['GET'], 'strategy-replay': ['GET'], 'strategy-journal': ['GET'], 'etf-raw-research': ['GET'], 'daily-cohort': ['GET'], 'period-rank': ['GET'], 'feed-check': ['GET']});
function sessionCookie(raw){
 if(typeof raw!=='string'||raw.length>4096)return null;
 return raw.match(/(?:^|;\s*)(atlas_owner_session=[a-zA-Z0-9._-]{40,180})(?:;|$)/)?.[1]??null;
}
function baseURL() {
  try {
    const raw=process.env.ATLAS_PAPER_BACKEND_URL || '';
    const u=new URL(raw);
    if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||!u.hostname)
      return null;
    return u.origin;
  }catch{return null;}
}
export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  // Static Vite projects on Vercel use /api/cloud-paper.js as the Function;
  // subpath wildcard functions are not registered in this deployment layout.
  const path=req.query?.action;
  if(!Object.hasOwn(allowed,path))return res.status(404).json({error:'not_found'});
  if(!allowed[path].includes(req.method)){
    res.setHeader('Allow',allowed[path].join(', '));
    return res.status(405).json({error:'method_not_allowed'});
  }
  const base=baseURL();
  if(path==='status'){
    const safe={configured:false,backendConnected:false,feedSourceConfigured:false,
      mode:'PAPER_ONLY',realOrdersEnabled:false};
    if(base===null)return res.status(200).json(safe);
    try{
      const health=await fetch(base+'/healthz',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
      if(!health.ok||!health.headers.get('content-type')?.startsWith('application/json'))return res.status(200).json(safe);
      const data=await health.json();
      if(data.mode!=='PAPER_ONLY'||data.realOrdersEnabled!==false)return res.status(200).json(safe);
      return res.status(200).json({...safe,backendConnected:data.backendConnected===true,
        feedSourceConfigured:data.feedSourceConfigured===true,configured:data.configured===true&&data.backendConnected===true});
    }catch{return res.status(200).json(safe)}
  }
  const bearer=typeof req.headers.authorization==='string'&&/^Bearer [^\s]{32,256}$/.test(req.headers.authorization)?req.headers.authorization:null;
  const cookie=sessionCookie(req.headers.cookie);
  const pinAction=path==='pin-login'||path==='pin-enroll';
  if(pinAction&&(typeof req.headers.host!=='string'||req.headers.origin!=='https://'+req.headers.host))return res.status(403).json({error:'origin_required'});
  if(path==='pin-enroll'&&!bearer)return res.status(401).json({error:'unauthorized'});
  if(path!=='session'&&!pinAction&&!bearer&&!cookie)return res.status(401).json({error:'unauthorized'});
  if(path==='session'&&req.method==='POST'&&!bearer)return res.status(401).json({error:'unauthorized'});
  if(path==='session'&&req.method==='GET'&&!cookie)return res.status(401).json({error:'unauthorized'});
  if(path==='session'&&req.method==='DELETE'&&!bearer&&!cookie)return res.status(401).json({error:'unauthorized'});
  // Cookie-authenticated session revocation must originate on this exact host.
  if(!bearer&&cookie&&['POST','DELETE'].includes(req.method)&&
     (typeof req.headers.host!=='string'||req.headers.origin!=='https://'+req.headers.host))
    return res.status(403).json({error:'origin_required'});
  // Private endpoints must reject anonymous callers even when the backend is not configured.
  if(base===null)return res.status(503).json({error:'cloud_paper_not_configured'});
  let body;
  if(req.method==='POST'){
    if(req.headers['content-type']?.split(';')[0]!=='application/json')
      return res.status(415).json({error:'JSON required'});
    if(pinAction&&(!req.body||typeof req.body.pin!=='string'||!/^\d{6}$/.test(req.body.pin)||Object.keys(req.body).length!==1))return res.status(400).json({error:'invalid_pin'});
    body=JSON.stringify(req.body);
    if(body.length>20_000)return res.status(413).json({error:'request_too_large'});
  }
  try{
    const query=new URLSearchParams();
    for(const key of ['day','symbol','strategy','source_day','as_of_day']){
      const value=req.query?.[key];
      if(typeof value==='string'&&value.length<=80)query.set(key,value);
    }
    const upstream=await fetch(base+'/api/cloud-paper/'+path+(query.size?'?'+query.toString():''),{
      method:req.method,
      headers:{...(bearer?{Authorization:bearer}:{}),...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},
      body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)
    });
    const contentType=upstream.headers.get('content-type')||'';
    if(!contentType.startsWith('application/json'))throw Error('invalid upstream');
    if(path==='session'||pinAction){
      const setCookie=upstream.headers.get('set-cookie');
      if(setCookie?.startsWith('atlas_owner_session=')&&setCookie.includes('HttpOnly')&&setCookie.includes('Secure')&&setCookie.includes('SameSite=Strict'))
        res.setHeader('Set-Cookie',setCookie);
    }
    const response=await upstream.json();
    // Never trust the upstream to return executable strings/HTML to users.
    return res.status(upstream.status).json(response);
  }catch{
    return res.status(503).json({error:'cloud_paper_unreachable'});
  }
}
