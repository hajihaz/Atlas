import {useEffect,useState} from 'react';
import {Area,AreaChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import {Activity,ArrowRight,LockKeyhole} from 'lucide-react';
import {buildCloudPaperSummary} from '../lib/cloudPaperDaybook.js';
import type {CloudPaperSummary} from '../lib/cloudPaperDaybook.js';
const money=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n);
export default function OverviewPaperChart({openPaper}:{openPaper:()=>void}){
 const [report,setReport]=useState<CloudPaperSummary|null>(null),[selected,setSelected]=useState(''),[range,setRange]=useState('All'),[error,setError]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  const load=async()=>{try{const response=await fetch('/api/research-snapshot?feed=paper',{cache:'no-store',credentials:'omit',signal:controller.signal});if(!response.ok)throw Error('Unavailable');const next=buildCloudPaperSummary(await response.json());if(!controller.signal.aborted){setReport(next);setError(false);}}catch{if(!controller.signal.aborted)setError(true);}};
  void load();const timer=setInterval(()=>void load(),60000);return()=>{controller.abort();clearInterval(timer)};
 },[]);
 const row=report?.strategies.find(s=>s.strategyId===selected)??report?.strategies[0];
 const history=row?.days.filter(d=>d.lastEquityINR!==null).map(d=>({date:d.dayIST,equity:d.lastEquityINR!})).sort((a,b)=>a.date.localeCompare(b.date))??[];
 const limit=range==='1W'?7:range==='1M'?30:Infinity;
 const last=history.at(-1)?.date;
 const points=last?history.filter(d=>(Date.parse(last)-Date.parse(d.date))/86400000<limit):[];
 const low=points.length?Math.min(...points.map(p=>p.equity)):0,high=points.length?Math.max(...points.map(p=>p.equity)):0;
 const padding=Math.max(1,Math.abs(high)*.005,(high-low)*.08);
 const domain:[number,number]=[Math.max(0,Math.floor(low-padding)),Math.ceil(high+padding)];
 const stale=error||!report?.lastAttemptAt||Date.now()-Date.parse(report.lastAttemptAt)>5*3600000||Date.parse(report.lastAttemptAt)>Date.now();
 return <section className="overview-paper-grid" aria-label="Recorded virtual paper performance">
  <article className="panel overview-equity">
   <div className="overview-card-head"><div><span className="premium-kicker">PUBLIC CRYPTO PAPER · VIRTUAL ONLY</span><h2>Paper equity</h2></div>
   <div className="overview-range" aria-label="Recorded history range">{['1W','1M','All'].map(v=><button key={v} type="button" aria-pressed={range===v} onClick={()=>setRange(v)}>{v}</button>)}</div></div>
   <div className="overview-equity-meta"><strong>{row?money(row.virtualEquityINR):'Unavailable'}</strong>
   {row&&<span className={row.totalModeledPnlINR<0?'negative':row.totalModeledPnlINR>0?'positive':'neutral'}>{money(row.totalModeledPnlINR)} modeled change</span>}</div>
   {row&&<label className="overview-strategy-label">Independent strategy <select value={row.strategyId} onChange={e=>setSelected(e.target.value)}>{report?.strategies.map(s=><option key={s.strategyId} value={s.strategyId}>{s.strategyName}</option>)}</select></label>}
   {points.length>=2?<div className="overview-equity-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={points} margin={{top:8,right:12,bottom:0,left:0}}>
    <defs><linearGradient id="overviewEquityFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#269d60" stopOpacity={.25}/><stop offset="100%" stopColor="#269d60" stopOpacity={0}/></linearGradient></defs>
    <CartesianGrid vertical={false} stroke="var(--pm-border)" strokeDasharray="4 4"/><XAxis dataKey="date" tickFormatter={v=>String(v).slice(5)} tick={{fill:'var(--pm-muted)',fontSize:11}} tickLine={false}/><YAxis domain={domain} tickFormatter={v=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(Number(v))} tick={{fill:'var(--pm-muted)',fontSize:11}} width={78} tickLine={false}/><Tooltip formatter={v=>money(Number(v))} contentStyle={{background:'var(--pm-surface)',color:'var(--pm-ink)',borderColor:'var(--pm-border)'}}/><Area dataKey="equity" name="Virtual equity" type="linear" stroke="var(--pm-accent)" fill="url(#overviewEquityFill)" strokeWidth={2.5} dot={{r:2}} isAnimationActive={false}/>
   </AreaChart></ResponsiveContainer></div>:<div className="overview-chart-empty"><Activity size={26}/><span>{error?'Published paper source unavailable.':'Not enough recorded checkpoints to chart this range.'}</span></div>}
   <p className="overview-source">{stale?'Historical snapshot · not live':'Recent published snapshot'}{report?.lastAttemptAt?' · '+new Date(report.lastAttemptAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':''}. Recorded dates only; no invented returns.</p>
  </article>
  <aside className="panel overview-paper-stats"><h2>Paper performance</h2><dl><div><dt>Recorded strategies</dt><dd>{report?report.strategies.length:'—'}</dd></div><div><dt>Closed modeled trades</dt><dd>{row?.closedTrades??'—'}</dd></div><div><dt>Observed win rate</dt><dd>{row?.observedWinRatePct==null?'—':row.observedWinRatePct.toFixed(1)+'%'}</dd></div><div><dt>Skipped intervals</dt><dd>{report?.skippedIntervals??'—'}</dd></div></dl><p><LockKeyhole size={15}/> NSE private ledger requires PIN.</p><button type="button" className="secondary-button" onClick={openPaper}>Open paper ledger <ArrowRight size={15}/></button></aside>
 </section>;
}
