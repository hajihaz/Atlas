import { lazy, Suspense, useEffect, useState } from 'react';
import {
  Activity, ArrowRight, ArrowUpRight, Bell, ChartNoAxesCombined,
  ChevronLeft, ChevronRight, CircleAlert, Clock3, Command, FileClock,
  History, Layers3, LayoutDashboard, LockKeyhole, Menu, Moon,
  MoreHorizontal, ShieldCheck, Sun, X, BarChart3, BookOpenText, TrendingUp,
} from 'lucide-react';
import RealMarketPage from './components/RealMarketPage';
import StrategyLabPage from './components/StrategyLabPage';
import DebateXPage from './components/DebateXPage';
import StockWatchPage from './components/StockWatchPage';
import PaperTrialsPage from './components/PaperTrialsPage';
import RiskAuditPage from './components/RiskAuditPage';
import {usePaperTrials} from './lib/usePaperTrials';
const LiveLabPage = lazy(() => import('./components/LiveLabPage'));
const IPOIntelligencePage = lazy(() => import('./components/IPOIntelligencePage'));

type Page='live'|'overview'|'ipo'|'markets'|'strategies'|'research'|'scalpstorm'|'debate'|'risk'|'orders'|'audit';
type Theme='light'|'dark';
const THEME_KEY='atlas.theme.preference';
function initialTheme():Theme{
  try{return window.localStorage.getItem(THEME_KEY)==='dark'?'dark':'light';}
  catch{return 'light';}
}
const nav=[
  {id:'live',title:'Live Paper Lab',Icon:Activity},
  {id:'overview',title:'Overview',Icon:LayoutDashboard},
  {id:'markets',title:'Market Watch',Icon:ChartNoAxesCombined},
  {id:'ipo',title:'IPO Intelligence',Icon:TrendingUp},
  {id:'strategies',title:'Strategies',Icon:Layers3},
  {id:'research',title:'Research Lab',Icon:BookOpenText},
  {id:'debate',title:'Debate X',Icon:BookOpenText},
  {id:'scalpstorm',title:'ScalpStorm X',Icon:BarChart3},
  {id:'risk',title:'Risk Center',Icon:ShieldCheck},
  {id:'orders',title:'Orders & Activity',Icon:History},
  {id:'audit',title:'Audit & Evidence',Icon:FileClock},
] as const;
const navGroups=[
  {label:'Markets',ids:['overview','live','markets','ipo']},
  {label:'Research',ids:['strategies','research','scalpstorm','debate']},
  {label:'Operations',ids:['orders','risk','audit']},
] as const;
const routeHashes:Record<Page,string>={live:'#live',overview:'#overview',ipo:'#ipo',markets:'#markets',strategies:'#strategies',research:'#research',scalpstorm:'#scalpstorm',debate:'#debate-x',risk:'#risk',orders:'#paper',audit:'#audit'};
function pageFromHash():Page {
  return (Object.keys(routeHashes) as Page[]).find(p=>routeHashes[p]===window.location.hash)??'live';
}
const facts=[
  {title:'Live-capital authorization',status:'BLOCKED',text:'Owner/compliance authorisation has not been granted.'},
  {title:'Authenticated NSE market data',status:'NOT CONNECTED',text:'Broker-owned credentials and licensed data access are required.'},
  {title:'Paper-trading ledger',status:'NOT VERIFIED',text:'No reconciled simulated orders or independently verified trade records.'},
  {title:'Crypto public references',status:'INDICATIVE',text:'Direct INR provider observations, not guaranteed executable prices.'},
  {title:'Independent execution gate',status:'BLOCKED',text:'This public frontend cannot place orders or enable real trading.'},
];
function SimplePage({page,go}:{page:Exclude<Page,'overview'|'markets'|'live'|'ipo'|'debate'>;go:(next:Page)=>void}){
  const data={
    strategies:{heading:'Strategies',desc:'Strategies require verified market data, reproducible results and risk approval.',title:'No verified live strategy results',
      detail:'Historical LEAN sample returns and illustrative portfolio simulations are no longer displayed as real performance.'},
    research:{heading:'Research Lab',desc:'Build research on market evidence, not archived example profits.',title:'Awaiting validated INR trading datasets',
      detail:'Point-in-time exchange data, source timestamps, a reproducible stock universe and an auditable paper ledger are required before returns can be shown.'},
    scalpstorm:{heading:'ScalpStorm X',desc:'Paper-trading research, without fabricated stock positions.',title:'Stock trading results not verified',
      detail:'Top-volume NSE stocks, exact entries and exits, margins, fees, profits and losses cannot be displayed as completed trades until source-matched real historical data and a reconciled ledger exist.'},
    risk:{heading:'Risk Center',desc:'Independent controls stay locked until verified.',title:'Trading authority remains blocked',
      detail:'No public-facing controls can place or authorize an order. A live execution permit requires separate owner review, broker integration and risk certification.'},
    orders:{heading:'Orders & Activity',desc:'Only actual or independently reconciled trading records belong here.',title:'No verified order records connected',
      detail:'An unavailable order history is not the same as zero executed orders. No authenticated broker account, statements or paper-trading ledger are connected.'},
    audit:{heading:'Audit & Evidence',desc:'Only verifiable current status; no outdated static test counts.',title:'Engineering evidence remains on GitHub',
      detail:'The previous static dashboard embedded older archived samples, old revision IDs and stale test totals. They have been removed from the active financial display. Review CI results and commit hashes directly at source.'},
  }[page];
  return <section className="real-empty-page">
    <div className="sub-page-header"><div className="breadcrumb">ATLAS <ChevronRight size={13}/> {data.heading.toUpperCase()}</div>
      <h1>{data.heading}</h1><p>{data.desc}</p></div>
    <div className="real-message"><LockKeyhole size={20}/><span><strong>Only verified data.</strong> No dollar examples, invented returns or placeholder trading profits are published here.</span></div>
    <div className="panel real-empty-card">
      <div className="real-empty-icon"><Activity size={27}/></div>
      <h2>{data.title}</h2><p>{data.detail}</p>
      <div className="real-empty-buttons">
        <button className="primary-button" type="button" onClick={()=>go('markets')}>Check market data <ArrowRight size={16}/></button>
        {page!=='risk'&&<button className="secondary-button" type="button" onClick={()=>go('risk')}>View risk controls <ShieldCheck size={16}/></button>}
      </div>
    </div>
    {page==='risk'?<div className="panel real-readiness">
      <h2>Execution readiness</h2>
      {facts.map(item=><div className="real-readiness-row" key={item.title}><div><strong>{item.title}</strong><p>{item.text}</p></div><span>{item.status}</span></div>)}
    </div>:<div className="panel real-evidence">
      <h2>Next verified milestone</h2>
      <p>Connect a legally authorized NSE quote source and validate point-in-time market data. Paper orders need separately approved risk checks, a simulated matching engine and an auditable persistent ledger.</p>
      {page==='audit'&&<a href="https://github.com/hajihaz/Atlas/actions" target="_blank" rel="noopener noreferrer" className="secondary-button">
        Review source CI evidence <ArrowUpRight size={16}/>
      </a>}
    </div>}
  </section>;
}
export default function App(){
  const [page,setPage]=useState<Page>(pageFromHash);
  const [collapsed,setCollapsed]=useState(false);
  const [mobileOpen,setMobileOpen]=useState(false);
  const [notices,setNotices]=useState(false);
  const paper=usePaperTrials();
  const [theme,setTheme]=useState<Theme>(initialTheme);
  useEffect(()=>{
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme=theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='light'?'#faf9f6':'#101713');
    try{window.localStorage.setItem(THEME_KEY, theme);}catch{/* restricted browser storage */}
  },[theme]);
  useEffect(()=>{
    const onHash=()=>{setPage(pageFromHash());setMobileOpen(false);setNotices(false);window.scrollTo({top:0,behavior:'auto'});};
    window.addEventListener('hashchange',onHash);
    return ()=>window.removeEventListener('hashchange',onHash);
  },[]);
  function go(next:Page){if(window.location.hash!==routeHashes[next])window.location.hash=routeHashes[next];setPage(next);setMobileOpen(false);setNotices(false);window.scrollTo({top:0,behavior:'auto'});}
  const label=nav.find(item=>item.id===page)?.title??'Overview';
  return <div className={'app-shell '+(collapsed?'sidebar-collapsed':'')}>
    {mobileOpen&&<button type="button" className="mobile-backdrop" onClick={()=>setMobileOpen(false)} aria-label="Close navigation"/>}
    <aside className={'sidebar '+(collapsed?'collapsed ':'')+(mobileOpen?'mobile-open':'')}>
      <div className="brand-section"><button className="brand" onClick={()=>go('overview')} aria-label="Atlas overview" type="button">
        <span className="brand-mark"><svg viewBox="0 0 42 42" fill="none" aria-hidden="true"><path d="M21 4 39 36H3L21 4Z" stroke="currentColor" strokeWidth="3"/><path d="M14 26h14M21 12v14" stroke="currentColor" strokeWidth="2.4"/></svg></span>
        {<span className="brand-copy"><strong>ATLAS<span className="brand-dot">.</span></strong><small>Trading workspace</small></span>}
      </button><button className="collapse-button" onClick={()=>setCollapsed(v=>!v)} aria-label="Toggle sidebar" type="button"><ChevronLeft size={18}/></button></div>
      <div className="sidebar-inner">
        <nav className="nav-links" aria-label="Main navigation">{navGroups.map(group=><div className="nav-group" key={group.label}>
          {<div className="nav-section-name">{group.label}</div>}
          {group.ids.map(id=>{const {title,Icon}=nav.find(item=>item.id===id)!;return <button key={id} type="button" title={title} className={'nav-link '+(page===id?'active':'')}
            onClick={()=>go(id)} aria-current={page===id?'page':undefined}><Icon size={18}/><span>{title}</span></button>;})}
        </div>)}</nav>
        <button className="nav-link safety-side" title="Capital execution locked" type="button" onClick={()=>go('risk')}><LockKeyhole size={18}/><span>Capital locked</span></button>
      </div>
      <div className="sidebar-footer">{<div className="sidebar-system-card"><span className="status-led"/><div><strong>Paper mode</strong><span>No real money</span></div><ShieldCheck size={17}/></div>}
        <button className="account-entry" type="button" onClick={()=>go('audit')}><span className="user-avatar">A</span>{<span className="account-name"><strong>Atlas Console</strong><small>Market observations</small></span>}<MoreHorizontal size={17}/></button>
      </div>
    </aside>
    <div className="app-body"><header className="topbar">
      <div className="topbar-left"><button className="icon-button mobile-menu" type="button" onClick={()=>setMobileOpen(true)} aria-label="Open menu"><Menu size={22}/></button>
        <span className="topbar-context"><strong>{label}</strong></span></div>
      <div className="topbar-right"><button type="button" className="icon-button theme-toggle" aria-label={theme === 'light'?'Switch to dark theme':'Switch to light theme'} aria-pressed={theme === 'dark'} onClick={()=>setTheme(v=>v==='light'?'dark':'light')}>{theme==='light'?<Moon size={18}/>:<Sun size={18}/>}</button>
        <span className="topbar-mode"><span className="mode-dot"/> Read-only INR</span><div className="topbar-separator"/>
        <div className="notice-wrap"><button type="button" className="icon-button header-bell" onClick={()=>setNotices(v=>!v)} aria-label="System notices"><Bell size={18}/><span className="notification-dot"/></button>
        {notices&&<div className="notice-popover"><strong>Atlas safety notice</strong><p>Real trades and stock market quotes are unverified. Public crypto references are indicative only. Live trading remains locked.</p><button type="button" onClick={()=>go('risk')}>Review safety <ArrowRight size={15}/></button></div>}</div>
        <button type="button" className="header-user" onClick={()=>go('audit')} aria-label="Audit and evidence">A</button>
      </div>
    </header><main className="main-content premium-page-view" key={page}>
      {page==='live'?<Suspense fallback={<div role="status" className="panel market-loading">Checking live INR sources…</div>}><LiveLabPage goStrategies={()=>go('strategies')} goMarkets={()=>go('markets')} goScalpStorm={()=>go('scalpstorm')}/></Suspense>:
        page==='overview'?<RealMarketPage variant="overview" paperGroup={paper.group} onNavigate={v=>go(v)}/>:
        page==='ipo'?<Suspense fallback={<div className='panel market-loading' role='status'>Loading IPO research…</div>}><IPOIntelligencePage/></Suspense>:
        page==='markets'?<StockWatchPage theme={theme} goResearch={()=>go('strategies')}/>:
        page==='debate'?<DebateXPage/>:
        page==='strategies'||page==='research'||page==='scalpstorm'?<StrategyLabPage mode={page} goRisk={()=>go('risk')}/>:
        page==='orders'?<PaperTrialsPage group={paper.group} statusMessage={paper.providerMessage}
          start={paper.start} pause={paper.pause} resume={paper.resume} clear={paper.clear}
          goStrategies={()=>go('strategies')}/>:
        page==='risk'||page==='audit'?<RiskAuditPage mode={page} group={paper.group}
          openPaper={()=>go('orders')} openResearch={()=>go('strategies')}/>:
        <SimplePage page={page} go={go}/>}

      <footer className="app-footer"><span>© 2026 ATLAS QUANTITATIVE SYSTEMS</span><div><span className="footer-safety-dot"/> All financial amounts in ₹ <span className="footer-separator">·</span> No verified broker portfolio <span className="footer-separator">·</span> Live trading blocked</div></footer>
    </main></div>
  </div>;
}
