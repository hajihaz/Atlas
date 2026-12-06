import {LockKeyhole, Eye, EyeOff} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {FormEvent} from 'react';

const names:Record<string,string> = {
  scalpstorm_x:'ScalpStorm X', scalpstorm_x2:'ScalpStorm X2', scalpstorm_x3:'ScalpStorm X3',
  scalpstorm_xtreme:'ScalpStorm Xtreme', vwap_precision:'VWAP Precision',
  rsi2_snapback:'RSI-2 Snapback', dual_momentum_rotation:'Dual Momentum Rotation',
};
type Account = {strategyId:string; paperFills:number; positionCount:number; pendingCount:number;
  realizedPnlINR:number; updatedAt:number};
const stamp = (time:number) => new Date(time).toLocaleString('en-IN',{
  timeZone:'Asia/Kolkata',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hour12:false,
})+' IST';
const money = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
const count = (n:number) => Number.isSafeInteger(n) && n>=0;
function readAccounts(data:{schema?:string; paperOnly?:boolean; realOrdersEnabled?:boolean; accounts?:Account[]}):Account[] {
  const rows=data?.accounts;
  if(data?.schema!=='atlas.seven-paper-accounts.v1' || data.paperOnly!==true || data.realOrdersEnabled!==false ||
    !Array.isArray(rows) || rows.length!==7 || rows.some(a=>!a || !Object.hasOwn(names,a.strategyId) ||
      !count(a.paperFills) || !count(a.positionCount) || !count(a.pendingCount) ||
      !Number.isFinite(a.realizedPnlINR) || !Number.isSafeInteger(a.updatedAt) || !a.updatedAt ||
      a.updatedAt>Date.now()+60000) || new Set(rows.map(a=>a.strategyId)).size!==rows.length)
    throw Error('The private ledger response could not be verified.');
  return Object.keys(names).map(id=>rows.find(row=>row.strategyId===id)!);
}

export default function NsePaperAccounts(){
  const [rows,setRows]=useState<Account[]>([]);
  const [locked,setLocked]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[readAt,setReadAt]=useState(0),[generation,refresh]=useState(0);
  const keyField=useRef<HTMLInputElement>(null),pinField=useRef<HTMLInputElement>(null),confirmField=useRef<HTMLInputElement>(null);
  const [mode,setMode]=useState<'pin'|'recovery'|'enroll'>('pin');
  const [show,setShow]=useState(false),[setup,setSetup]=useState(false);
  function choose(next:'pin'|'recovery'|'enroll'){setMode(next);setShow(false);setError('');}


  useEffect(()=>{
    const controller=new AbortController();
    let running=false;
    async function load(){
      if(running)return;
      running=true;
      try {
        const res=await fetch('/api/cloud-paper?action=seven-accounts',{cache:'no-store',credentials:'same-origin',
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
        if(controller.signal.aborted)return;
        if(res.status===401){setRows([]);setLocked(true);return;}
        if(!res.ok)throw Error('Private ledger unavailable.');
        const verified=readAccounts(await res.json());
        if(!controller.signal.aborted){setRows(verified);setReadAt(Date.now());setLocked(false);setError('');}
      }catch(e){if(!controller.signal.aborted){setRows([]);setError(e instanceof Error?e.message:'Private ledger unavailable.');}}
      finally{running=false;}
    }
    void load();
    const timer=setInterval(()=>{if(!document.hidden)void load();},60000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[generation]);

  async function session(event?:FormEvent){
    event?.preventDefault();
    const login=Boolean(event);
    const secret=keyField.current?.value??'',pin=pinField.current?.value??'',confirm=confirmField.current?.value??'';
    if(login&&mode==='enroll'&&pin!==confirm){setError('PINs do not match.');return;}
    if(keyField.current)keyField.current.value='';
    if(pinField.current)pinField.current.value='';
    if(confirmField.current)confirmField.current.value='';
    setBusy(true);setError('');
    try {
      const action=!login||mode==='recovery'?'session':mode==='enroll'?'pin-enroll':'pin-login';
      const response=await fetch('/api/cloud-paper?action='+action,{method:login?'POST':'DELETE',cache:'no-store',
        credentials:'same-origin',signal:AbortSignal.timeout(12000),
        ...(login?{headers:{...(mode!=='pin'?{Authorization:'Bearer '+secret}:{}),'Content-Type':'application/json'},
          body:JSON.stringify(mode==='recovery'?{}:{pin})}:{})});
      if(!response.ok)throw Error(!login?'Sign-out could not be confirmed.':response.status===401?
        mode==='pin'?'PIN unavailable or incorrect. After five attempts use your recovery key to reset it.':'Recovery key not accepted.':
        'Sign-in service unavailable. Your ledger is unchanged.');
      setSetup(false);choose('pin');setRows([]);setReadAt(0);setLocked(!login);refresh(v=>v+1);
    }catch(e){setError(e instanceof Error?e.message:'Session unavailable.');}
    finally{setBusy(false);}
  }
  return <section className={'panel paper-forward-ledger owner-ledger '+(locked||setup?'owner-locked':'')} aria-label="Private NSE paper ledger">
    <div className="research-detail-title"><h2>NSE paper accounts</h2>
    {rows.length>0&&<button className="secondary-button" disabled={busy} onClick={()=>void session()}>Sign out</button>}</div>
    {error&&<p role="alert">{error}</p>}
    {rows.length>0&&!setup&&<button className="secondary-button" onClick={()=>{choose('enroll');setSetup(true);}}>Set or reset security PIN</button>}
    {locked||setup?<form key={mode} onSubmit={session} className="owner-pin-form"><div className="owner-lock-icon"><LockKeyhole size={28}/></div>
      <h3>{mode==='enroll'?'Create or reset your 6-digit PIN':mode==='pin'?'Unlock paper account':'Sign in with recovery key'}</h3>
      {mode==='pin'&&<p>Enter your 6-digit security PIN.</p>}
      {mode==='enroll'&&<p>Authorize with your existing recovery key once. Your PIN is for read-only paper access. Five unsuccessful attempts require recovery.</p>}
      {mode!=='pin'&&<label htmlFor="nse-owner-key">Owner recovery key
      <input ref={keyField} id="nse-owner-key" type={show?'text':'password'} autoComplete="off" required minLength={32} maxLength={256}/></label>}
      {mode!=='recovery'&&<label htmlFor="nse-owner-pin">6-digit PIN
      <input ref={pinField} id="nse-owner-pin" className="owner-pin-input" type={show?'text':'password'} inputMode="numeric" autoComplete="off" required pattern="[0-9]{6}" minLength={6} maxLength={6}/></label>}
      {mode==='enroll'&&<label htmlFor="nse-owner-confirm">Confirm PIN
      <input ref={confirmField} id="nse-owner-confirm" className="owner-pin-input" type={show?'text':'password'} inputMode="numeric" autoComplete="off" required pattern="[0-9]{6}" minLength={6} maxLength={6}/></label>}
      <button type="button" className="owner-show" onClick={()=>setShow(v=>!v)}>{show?<EyeOff size={15}/>:<Eye size={15}/>} {show?'Hide':'Show'} credentials</button>
      <button className="primary-button" disabled={busy}>{mode==='enroll'?'Save PIN and unlock':'Open private ledger'}</button>
      <div className="owner-other-actions">{mode!=='enroll'&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>choose('enroll')}>Set or reset security PIN</button>}
      {mode!=='recovery'&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>choose('recovery')}>Use recovery key instead</button>}
      {mode!=='pin'&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>{choose('pin');setSetup(false);}}>Back to PIN</button>}
      </div></form>:
    rows.length>0?<><p>Cloud ledger checked {stamp(readAt)}. All amounts are virtual.</p>
    <div className="research-trade-scroll"><table><thead><tr><th>Strategy</th><th>Fills</th><th>Open positions</th>
      <th>Pending</th><th>Realized P&amp;L</th><th>Last account change</th></tr></thead>
      <tbody>{rows.map(a=><tr key={a.strategyId}><td>{names[a.strategyId]}</td><td>{a.paperFills}</td>
        <td>{a.positionCount}</td><td>{a.pendingCount}</td><td>{money.format(a.realizedPnlINR)}</td>
        <td>{stamp(a.updatedAt)}</td></tr>)}</tbody></table></div></>:
    !error&&<p role="status">Reading the private ledger…</p>}
  </section>;
}
