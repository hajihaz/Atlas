import {nseDayClosure} from '../../../frontend/lib/nse-regular-day.js';
/* Atlas independent free-tier cloud paper worker. NEVER routes real orders. */
import {collectMisSnapshot,collectWatchedQuotes,verifyAnalyticsFeed,verifyMisSourceReachability,homeMarketQuotes} from './upstox-feed.js';
import {archiveHistoryPilot,readHistoryPilot} from './upstox-history-pilot.js';
import {archiveHistoryCohort,archiveScheduledCohortStep,readHistoryCohort} from './upstox-history-cohort.js';
import {readCohortBacktest} from './history-backtest.js';
import {catalog as sevenStrategyCatalog} from './seven-strategy-replay.js';
import {readIntradayStrategyReplay,readMarketReplay} from './strategy-replay-reader.js';
import {archiveTopVolumeStep,readTopVolumeHistory,topVolumeRoster} from './top-volume-history.js';
import {archiveLiveMisIdentity} from './mis-identity-archive.js';
import {captureScheduledMinute,captureOpeningSeed,readLiveMinuteStatus} from './live-minute-capture.js';
import {archiveSupplemental,probeSupplemental} from './supplemental-sources.js';
import {collectGiftOpening,collectXtremeContext,probeExtraSource} from './forward-context.js';
import {EXTRA_INTRADAY} from './forward-extra.js';
import {collectPeriodCalendar,probePeriodSource} from './forward-period-source.js';
import {runPeriodForward} from './forward-period-run.js';
import {runForwardX,readForwardX} from './forward-x-run.js';
import {verifyNiftyHistoricalSource,verifyNiftyOhlcSource} from './nifty-open-archive.js';
import {archiveNiftyLiveOhlc,readNiftyOpening} from './nifty-live-ohlc.js';
import {readNseEodTop} from './nse-eod-top.js';
import {archiveDailyCohort,readDailyCohort,scheduledDailyCohortStep,verifyDailySource} from './upstox-daily-cohort.js';
import {readFastPeriodRank} from './fast-period-rank.js';
import {listSevenAccounts} from './seven-paper-store.js';
import {readStrategyJournal} from './strategy-journal.js';
import {queueForwardX,queueForwardStrategy,tickAllForward,readSevenBookStatus,requestCarryoverRecovery} from './seven-forward-paper.js';
import {verifyEtfSource} from './etf-source-check.js';
import {archiveEtfDaily,readEtfDaily} from './etf-daily-archive.js';
import {runRawEtfResearch,readRawEtfResearch} from './etf-raw-research.js';
import {verifyNseSourceReachability} from './nse-source-probe.js';
import {ownerSessionValid,createOwnerSession,clearOwnerSession} from './owner-session.js';
import {enrollPin,verifyPin,pinSessionSecret,validPin} from './owner-pin.js';
import {archiveNseReference,verifyNseReference,scheduledNseReferenceStep} from './nse-reference-archive.js';
const MAX_DELAY=90000,MAX_STALENESS=15000,CAPITAL=10000000;
const SYMBOL=/^(?=.{1,30}$)(?=.*[A-Z])[A-Z0-9&-]+$/;
const IST_FORMATTER = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const reply=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'}});
const row=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const rows=(db,sql,...args)=>db.prepare(sql).bind(...args).all().then(r=>r.results);
const log=(db,now,type,message)=>db.prepare('INSERT INTO events(observed_ms,type,message) VALUES(?,?,?)').bind(now,type,message.slice(0,290));
const dateStr=ms=>new Date(ms).toISOString();
function ist(ms){const parts=Object.fromEntries(IST_FORMATTER.formatToParts(ms).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));return {day:`${parts.year}-${parts.month}-${parts.day}`,minute:Number(parts.hour)*60+Number(parts.minute),weekday:!['Sat','Sun'].includes(parts.weekday)};}
function session(ms){const x=ist(ms);return !nseDayClosure(x.day,!x.weekday)&&x.minute>=555&&x.minute<930;}
function parseDate(text){if(typeof text!=='string'||!/^\d{4}-\d\d-\d\dT/.test(text)||!/(Z|[+-]\d\d:\d\d)$/.test(text))throw Error('timezone required');const x=Date.parse(text);if(!Number.isFinite(x))throw Error('invalid timestamp');return x;}
function authorized(req,token){if(typeof token!=='string'||token.length<32)return false;const a=new TextEncoder().encode(req.headers.get('Authorization')||''),b=new TextEncoder().encode('Bearer '+token);if(a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a[i]^b[i];return n===0;}
async function readBody(req){if(req.headers.get('content-type')?.split(';')[0]!=='application/json')throw Error('JSON content-type required');const text=await req.text();if(text.length>2000000)throw Error('body too large');const payload=JSON.parse(text);if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('invalid JSON object');return payload;}
function fresh(q,now){return q&&q.exchange_open===1&&session(now)&&q.observed_ms<=now+2000&&now-q.observed_ms<=MAX_STALENESS;}
async function overview(db,now){
 const account=await row(db,'SELECT cash_paise FROM account WHERE id=1');
 const orders=await rows(db,'SELECT id,kind,symbol,side,qty,due_ms,status,fill_paise,fee_paise,reason,trigger_condition,trigger_price_paise,expires_ms FROM orders ORDER BY created_ms DESC,id DESC LIMIT 100');
 const positions=await rows(db,'SELECT symbol,qty FROM positions WHERE qty!=0 ORDER BY symbol');
 const events=await rows(db,'SELECT * FROM events ORDER BY id DESC LIMIT 40');
 const strategy=(await row(db,"SELECT value FROM settings WHERE key='strategy_enabled'"))?.value==='1';
 const phase=await row(db,'SELECT * FROM runs ORDER BY completed_ms DESC LIMIT 1');
 // One aggregate query prices every holding, even if an owner has >50 symbols;
 // D1 Free must never issue a separate quote query per holding.
 const valuation=await row(db,`SELECT COALESCE(SUM(p.qty*q.price_paise),0) holdings_paise,
 COALESCE(SUM(CASE WHEN q.symbol IS NULL OR q.exchange_open!=1
 OR q.observed_ms<? OR q.observed_ms>? THEN 1 ELSE 0 END),0) stale_count
 FROM positions p LEFT JOIN quotes q ON q.symbol=p.symbol WHERE p.qty!=0`,now-MAX_STALENESS,now+2000);
 const equity=positions.length&&(!session(now)||valuation.stale_count>0)?null:account.cash_paise+valuation.holdings_paise;
 return {mode:'PAPER_ONLY',realOrdersEnabled:false,cash_paise:account.cash_paise,equity_paise:equity,
  positions,orders:orders.map(o=>({...o,due_at:dateStr(o.due_ms),expires_at:o.expires_ms?dateStr(o.expires_ms):null})),
  events:events.map(e=>({...e,observed_at:dateStr(e.observed_ms)})),
  strategy_enabled:strategy,strategy:'NSE_TOP_VOLUME_0940_EXIT_1515',
  last_strategy_phase:phase?{status:phase.status,reason:phase.reason,completed_at:dateStr(phase.completed_ms)}:null,
  server_time:dateStr(now),market_session:session(now)};
}
async function daybook(db,day,now){
 if(typeof day!=='string'||!/^\d{4}-\d\d-\d\d$/.test(day)||
  !Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)
  throw Error('invalid session date');
 const coverage=await row(db,'SELECT eligible_count,observed_ms,nifty_change_bps,source FROM coverage WHERE session=?',day);
 const count=await row(db,'SELECT COUNT(*) AS n,COUNT(instrument_key) AS keyed,COUNT(DISTINCT instrument_key) AS distinct_keys FROM entry_snapshots WHERE session=?',day);
 const top=await rows(db,'SELECT symbol,price_paise,cumulative_volume,observed_ms,source FROM entry_snapshots WHERE session=? ORDER BY cumulative_volume DESC,symbol ASC LIMIT 10',day);
 const phases=await rows(db,'SELECT phase,status,reason,completed_ms FROM runs WHERE session=? ORDER BY completed_ms',day);
 const strategyOrders=await rows(db,"SELECT kind,status,COUNT(*) AS count FROM orders WHERE client_key LIKE ? GROUP BY kind,status ORDER BY kind,status",day+'-%');
 const account=await row(db,'SELECT cash_paise FROM account WHERE id=1');
 const positions=await rows(db,'SELECT symbol,qty FROM positions WHERE qty!=0 ORDER BY symbol');
 return {mode:'PAPER_ONLY',realOrdersEnabled:false,session:day,
  coverage:coverage?{...coverage,received_at:dateStr(coverage.observed_ms)}:null,
  entry_snapshot_count:count?.n||0,keyed_snapshot_count:count?.keyed||0,
  complete_0940_snapshot:Boolean(coverage&&count?.n===coverage.eligible_count&&count.n>=500&&
   count.keyed===count.n&&count.distinct_keys===count.n),
  top_volume:top.map(q=>({...q,received_at:dateStr(q.observed_ms)})),
  phases:phases.map(p=>({...p,completed_at:dateStr(p.completed_ms)})),
  strategy_orders:strategyOrders,
  current_virtual_ledger:{cash_paise:account.cash_paise,positions,as_of:dateStr(now)}};
}
async function dataAvailability(env){
 if(!env.HISTORY_DB)throw Error('private history unavailable');
 const history=env.HISTORY_DB;
 const [minute,daily,reference,full,nifty,liveMinutes,openingSeeds,etfRaw]=await Promise.all([
  rows(history,'SELECT source_date AS day,COUNT(*) AS symbols,MIN(candle_count) AS min_bars,MAX(candle_count) AS max_bars FROM history_samples GROUP BY source_date ORDER BY source_date DESC LIMIT 90'),
  rows(history,'SELECT source_date AS day,COUNT(*) AS symbols,MIN(candle_count) AS min_bars,MAX(candle_count) AS max_bars FROM daily_history_samples GROUP BY source_date ORDER BY source_date DESC LIMIT 90'),
  rows(history,'SELECT source_date AS day,COUNT(*) AS files FROM nse_reference_receipts GROUP BY source_date ORDER BY source_date DESC LIMIT 90'),
  rows(env.DB,'SELECT c.session AS day,c.eligible_count AS eligible,COUNT(s.symbol) AS captured,COUNT(s.instrument_key) AS keyed FROM coverage c LEFT JOIN entry_snapshots s ON s.session=c.session GROUP BY c.session ORDER BY c.session DESC LIMIT 90'),
  rows(history,'SELECT source_date AS day,COUNT(*) AS bars FROM nifty_open_ohlc_receipts GROUP BY source_date ORDER BY source_date DESC LIMIT 90'),
  rows(history,'SELECT source_date AS day,COUNT(*) AS minutes FROM live_minute_receipts GROUP BY source_date ORDER BY source_date DESC LIMIT 90'),
  rows(history,'SELECT source_date AS day,COUNT(*) AS seeds FROM live_opening_seed GROUP BY source_date ORDER BY source_date DESC LIMIT 90'),
  rows(history,'SELECT source_day AS day,COUNT(*) AS symbols,MIN(candle_count) AS min_bars,MAX(candle_count) AS max_bars FROM etf_daily_receipts GROUP BY source_day ORDER BY source_day DESC LIMIT 90')
 ]);
 return {mode:'PAPER_ONLY',realOrdersEnabled:false,as_of:new Date().toISOString(),
  minute:{days:minute.length,dates:minute},daily:{days:daily.length,dates:daily},
  nse_reference:{days:reference.length,dates:reference},
  full_0940:{days:full.length,dates:full},nifty_open:{days:nifty.length,dates:nifty},
  live_minute:{days:liveMinutes.length,dates:liveMinutes},opening_seed:{days:openingSeeds.length,dates:openingSeeds},
  etf_raw:{days:etfRaw.length,dates:etfRaw},
  note:'Live minute receipts, opening seeds and after-close samples are separate source evidence, not paper fills.'};
}
async function schedule(db,data,now){
 if(typeof data.symbol!=='string'||!SYMBOL.test(data.symbol)||!['BUY','SELL'].includes(data.side)||
  !Number.isSafeInteger(data.quantity)||data.quantity<=0||data.quantity>100000)throw Error('invalid order');
 const due=parseDate(data.scheduled_at);
 if(due<now||due>now+30*86400000||!session(due))throw Error('invalid market schedule');
 const key=data.idempotency_key;
 if(typeof key!=='string'||!/^[A-Za-z0-9_-]{12,80}$/.test(key))throw Error('invalid idempotency key');
 const trigger=data.trigger;
 if(trigger!==undefined&&(!trigger||typeof trigger!=='object'||Array.isArray(trigger)||
   !['AT_OR_ABOVE','AT_OR_BELOW'].includes(trigger.condition)||
   !Number.isSafeInteger(trigger.price_paise)||trigger.price_paise<=0))throw Error('invalid price trigger');
 if(trigger===undefined&&data.expires_at!==undefined)throw Error('invalid price trigger expiry');
 const expiry=trigger?parseDate(data.expires_at):null;
 if(trigger&&(expiry<=due||expiry>now+30*86400000))throw Error('invalid price trigger expiry');
 const kind=trigger?'PRICE_TRIGGER':'MANUAL';
 const prior=await row(db,'SELECT * FROM orders WHERE client_key=?',key);
 if(trigger&&!prior){const active=await row(db,"SELECT COUNT(*) AS n FROM orders WHERE kind='PRICE_TRIGGER' AND status='QUEUED' AND expires_ms>=?",now);
  if(active.n>=10)throw Error('price trigger capacity reached');}
 await db.prepare('INSERT OR IGNORE INTO orders(id,client_key,kind,symbol,side,qty,due_ms,created_ms,trigger_condition,trigger_price_paise,expires_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
  .bind(crypto.randomUUID(),key,kind,data.symbol,data.side,data.quantity,due,now,trigger?.condition??null,trigger?.price_paise??null,expiry).run();
 const existing=await row(db,'SELECT * FROM orders WHERE client_key=?',key);
 if(existing.kind!==kind||existing.symbol!==data.symbol||existing.side!==data.side||existing.qty!==data.quantity||
  existing.due_ms!==due||existing.trigger_condition!==(trigger?.condition??null)||
  existing.trigger_price_paise!==(trigger?.price_paise??null)||existing.expires_ms!==expiry)throw Error('idempotency conflict');
 return {id:existing.id,status:existing.status,kind,realOrdersEnabled:false};
}
async function cancel(db,id,now){if(typeof id!=='string')throw Error('invalid id');const result=await db.prepare("UPDATE orders SET status='CANCELLED',completed_ms=? WHERE id=? AND kind IN ('MANUAL','PRICE_TRIGGER') AND status='QUEUED'").bind(now,id).run();if(result.meta.changes!==1)throw Error('order no longer cancellable');return {id,status:'CANCELLED'};}
async function ingest(db,body,now,sourceName){if(!sourceName||typeof sourceName!=='string')throw Error('verified feed source not configured');if(!Array.isArray(body.quotes)||body.quotes.length<1||body.quotes.length>4000)throw Error('invalid quote batch');const seen=new Set(),normalized=[],observedSessionCache=new Map();for(const q of body.quotes){if(!q||typeof q.symbol!=='string'||!SYMBOL.test(q.symbol)||seen.has(q.symbol)||!Number.isSafeInteger(q.price_paise)||q.price_paise<=0||!Number.isSafeInteger(q.cumulative_volume)||q.cumulative_volume<0||q.source!==sourceName||q.exchange_open!==true)throw Error('invalid source quote');const observed=parseDate(q.observed_at);if(!observedSessionCache.has(observed))observedSessionCache.set(observed,session(observed));if(!observedSessionCache.get(observed)||observed>now+2000||now-observed>MAX_STALENESS)throw Error('stale source quote');seen.add(q.symbol);normalized.push({...q,observed});}
const cv=body.coverage;if(!cv&&normalized.length>30)throw Error('intraday quote batch capped at 30 symbols without coverage');
if(cv&&![579,580].includes(ist(now).minute))throw Error('full-universe snapshots only accepted at the 09:39–09:40 entry window');
if(cv!==undefined&&(cv?.complete!==true||!Number.isSafeInteger(cv.eligible_count)||cv.eligible_count!==normalized.length||normalized.length<500||!Number.isSafeInteger(cv.nifty_change_bps)||Math.abs(cv.nifty_change_bps)>10000||Math.max(...normalized.map(x=>x.observed))-Math.min(...normalized.map(x=>x.observed))>8000))throw Error('invalid complete NSE universe');if(cv&&await row(db,'SELECT 1 FROM coverage WHERE session=?',ist(normalized[0].observed).day))throw Error('full-universe daily quota already consumed');
// On Workers Free, D1 permits only 50 queries per invocation. A single bound JSON
// array + SQLite json_each inserts the whole point-in-time quote snapshot in one
// SQL statement, rather than 500-4000 individual D1 queries.
if(cv&&normalized.some(q=>typeof q.instrument_key!=='string'||!/^NSE_EQ\|[A-Z0-9]{8,20}$/.test(q.instrument_key)))throw Error('full-universe instrument identity missing');
if(cv&&new Set(normalized.map(q=>q.instrument_key)).size!==normalized.length)throw Error('duplicate full-universe instrument identity');
const rowsJson=JSON.stringify(normalized.map(q=>[q.symbol,q.price_paise,q.cumulative_volume,q.observed,sourceName,q.instrument_key??null]));
if(rowsJson.length>1600000)throw Error('quote batch too large for free worker');
const quoteStatement=db.prepare(`INSERT INTO quotes(symbol,price_paise,cumulative_volume,observed_ms,source,exchange_open)
 SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),
        json_extract(value,'$[3]'),json_extract(value,'$[4]'),1
 FROM json_each(?) WHERE 1=1
 ON CONFLICT(symbol) DO UPDATE SET price_paise=excluded.price_paise,
 cumulative_volume=excluded.cumulative_volume,observed_ms=excluded.observed_ms,
 source=excluded.source,exchange_open=1
 WHERE excluded.observed_ms>=quotes.observed_ms+12000`).bind(rowsJson);
const statements=[quoteStatement];
if(cv){
 const day=ist(normalized[0].observed).day;
 statements.push(db.prepare(`INSERT INTO coverage(session,eligible_count,observed_ms,nifty_change_bps,source)
 VALUES(?,?,?,?,?) ON CONFLICT(session) DO UPDATE SET eligible_count=excluded.eligible_count,
 observed_ms=excluded.observed_ms,nifty_change_bps=excluded.nifty_change_bps,
 source=excluded.source WHERE excluded.observed_ms>coverage.observed_ms`).bind(
 day,normalized.length,Math.max(...normalized.map(x=>x.observed)),cv.nifty_change_bps,sourceName));
 // Preserve the exact accepted 09:40 cohort before later watched quotes replace
 // the rolling quote table. A single bound JSON statement stays within D1 Free.
 statements.push(db.prepare(`INSERT OR IGNORE INTO entry_snapshots(session,symbol,price_paise,cumulative_volume,observed_ms,source,instrument_key)
 SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),
        json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]') FROM json_each(?)`).bind(day,rowsJson));
}
await db.batch(statements);
return {accepted:normalized.length,realOrdersEnabled:false};}
async function skip(db,order,now,reason){
// The D1 trigger writes the SKIP event only when the guarded state transition
// succeeds. Competing cron invocations cannot generate duplicate skip audits.
await db.prepare("UPDATE orders SET status='SKIPPED',completed_ms=?,reason=? WHERE id=? AND status='QUEUED'")
 .bind(now,reason,order.id).run();
}
async function fill(db,o,now){if(o.status!=='QUEUED')return false;
// One joined D1 read gives source, position and cash snapshot; the UPDATE guard
// below re-checks these values atomically so concurrent cron jobs cannot double-fill.
const q=await row(db,`SELECT q.*,COALESCE(p.qty,0) AS held_qty,p.entry_paise,p.intraday,
 a.cash_paise FROM quotes q CROSS JOIN account a LEFT JOIN positions p ON p.symbol=q.symbol
 WHERE q.symbol=? AND a.id=1`,o.symbol);
if(!fresh(q,now)){
 if(o.kind==='PRICE_TRIGGER')return false;
 await skip(db,o,now,'MISSING_OR_STALE_MARKET_QUOTE');return false;
}
if(o.kind==='PRICE_TRIGGER'){
 if(now>o.expires_ms){await skip(db,o,now,'TRIGGER_EXPIRED');return false;}
 if(o.trigger_condition==='AT_OR_ABOVE'&&q.price_paise<o.trigger_price_paise||
    o.trigger_condition==='AT_OR_BELOW'&&q.price_paise>o.trigger_price_paise)return false;
}
const position={qty:q.held_qty,entry_paise:q.entry_paise,intraday:q.intraday},held=q.held_qty;
if(o.kind==='ENTRY'&&held!==0){await skip(db,o,now,'EXISTING_POSITION');return false;}
if(o.side==='SELL'&&o.kind!=='ENTRY'&&held<o.qty){await skip(db,o,now,'INSUFFICIENT_HOLDINGS');return false;}
// A manual BUY may cover an existing short, but must never reverse it
// into an untracked long in the same simulated settlement.
if(o.side==='BUY'&&held<0&&o.qty>-held){await skip(db,o,now,'SHORT_REVERSAL_NOT_ALLOWED');return false;}
const slip=Math.ceil(q.price_paise*5/10000),px=o.side==='BUY'?q.price_paise+slip:Math.max(1,q.price_paise-slip),notional=o.qty*px,fee=Math.ceil(notional*10/10000),cost=notional+fee;
if(!Number.isSafeInteger(cost)){await skip(db,o,now,'AMOUNT_OVERFLOW');return false;}
if(o.side==='BUY'&&q.cash_paise<cost){await skip(db,o,now,'INSUFFICIENT_CASH');return false;}
// A snapshot of the current short book is evaluated *inside* the guarded
// settlement UPDATE below. Do not issue an extra D1 read per short entry:
// ten selections otherwise exceed the 50-query Workers Free invocation cap.

const execution=crypto.randomUUID();
const shortEntry=o.side==='SELL'&&o.kind==='ENTRY';
const reservesRequired=o.side==='BUY'&&held>=0; // Covering a paper short releases its own proceeds.
const shortExposureGate=shortEntry?` AND NOT EXISTS (
 SELECT 1 FROM positions p LEFT JOIN quotes q ON q.symbol=p.symbol
 WHERE p.qty<0 AND (q.symbol IS NULL OR q.exchange_open!=1
   OR q.observed_ms<? OR q.observed_ms>?))
 AND ? + COALESCE((SELECT SUM(ABS(p.qty)*q.price_paise)
 FROM positions p JOIN quotes q ON q.symbol=p.symbol WHERE p.qty<0),0)<=?`:'';
const collateralGate=reservesRequired?` AND NOT EXISTS (
 SELECT 1 FROM positions WHERE qty<0 AND (entry_paise IS NULL OR entry_paise<=0))
 AND (SELECT cash_paise FROM account WHERE id=1)-
 COALESCE((SELECT SUM(ABS(qty)*entry_paise) FROM positions WHERE qty<0),0)>=?`:'';
const guard="AND COALESCE((SELECT qty FROM positions WHERE symbol=?),0)=?"+
 (o.side==='BUY'?' AND (SELECT cash_paise FROM account WHERE id=1)>=?':'')+
 " AND (SELECT observed_ms FROM quotes WHERE symbol=?)=?"+shortExposureGate+collateralGate;
const guardedArgs=[o.symbol,held,...(o.side==='BUY'?[cost]:[]),o.symbol,q.observed_ms,...(shortEntry?[now-MAX_STALENESS,now+2000,notional,CAPITAL]:[]),...(reservesRequired?[cost]:[])];
// D1 Free allows 50 queries per invocation: the single guarded UPDATE invokes
// atlas_settle_paper_fill, an SQLite trigger created by schema.sql. Thus a
// simulated fill settles its cash, position, and audit row atomically without
// issuing four separate Worker->D1 queries for every selected stock.
const updated=await db.prepare(`UPDATE orders SET status='FILLED',fill_paise=?,fee_paise=?,
 completed_ms=?,execution_id=? WHERE id=? AND status='QUEUED' ${guard}
 RETURNING execution_id`).bind(px,fee,now,execution,o.id,...guardedArgs).first();
// Failed optimistic guards are visible SKIPPED attempts, not silent queued
// orders. Concurrent winners are already FILLED and the guarded skip does
// nothing, so their one-and-only settlement remains intact.
if(updated?.execution_id!==execution){
 await skip(db,o,now,'STATE_OR_RISK_GUARD_FAILED');
 return false;
}
return true;
}
async function strategyOrder(db,day,phase,symbol,side,qty,now){if(qty<1)return;const key=`${day}-${phase}-${symbol}`;
let o=await row(db,"INSERT OR IGNORE INTO orders(id,client_key,kind,symbol,side,qty,due_ms,created_ms) VALUES(?,?,?,?,?,?,?,?) RETURNING *",crypto.randomUUID(),key,phase,symbol,side,qty,now,now);
if(!o)o=await row(db,'SELECT * FROM orders WHERE client_key=?',key);
if((phase==='STOP'||phase==='EXIT'||phase==='RECOVERY')&&o.status==='SKIPPED'&&o.reason==='MISSING_OR_STALE_MARKET_QUOTE'){
  await db.prepare("UPDATE orders SET status='QUEUED',reason=NULL,completed_ms=NULL WHERE id=? AND status='SKIPPED' AND reason='MISSING_OR_STALE_MARKET_QUOTE'").bind(o.id).run();
  o=await row(db,'SELECT * FROM orders WHERE client_key=?',key);
}
if(o.status==='QUEUED')await fill(db,o,now);}

async function strategyPhases(db,now,enabled){const t=ist(now);if(!session(now))return;
 // Prior-session paper positions are a failed exit, not a fresh intraday entry.
 // Try bounded, time-stamped recovery at each premarket minute. Four attempts
 // per Cron stay inside the Workers Free D1 query limit, even for stale quotes.
 if(t.minute<580){
  const carry=await rows(db,`SELECT p.symbol,p.qty FROM positions p LEFT JOIN quotes q ON q.symbol=p.symbol
   WHERE p.intraday=1 AND p.qty!=0 ORDER BY q.observed_ms DESC,p.symbol LIMIT 4`);
  if(carry.length){
   await db.prepare("INSERT OR IGNORE INTO runs(session,phase,status,reason,completed_ms) VALUES(?,'ENTRY','SKIPPED','CARRYOVER_RECOVERY',?)").bind(t.day,now).run();
   for(const p of carry)await strategyOrder(db,t.day,'RECOVERY',p.symbol,p.qty>0?'SELL':'BUY',Math.abs(p.qty),now);
  }
  return;
 }
 if(t.minute===580&&enabled){
  if(await row(db,"SELECT 1 FROM runs WHERE session=? AND phase='ENTRY'",t.day))return;
  if(await row(db,'SELECT 1 FROM positions WHERE intraday=1 AND qty!=0 LIMIT 1'))return;
  const c=await row(db,'SELECT * FROM coverage WHERE session=?',t.day);
  if(!c||!fresh({exchange_open:1,observed_ms:c.observed_ms},now))return;
  const count=await row(db,'SELECT COUNT(*) AS n FROM quotes WHERE observed_ms BETWEEN ? AND ? AND exchange_open=1',now-MAX_STALENESS,now+2000);
  if(count.n!==c.eligible_count||count.n<500)return;
  if(Math.abs(c.nifty_change_bps)<20){await db.prepare("INSERT OR IGNORE INTO runs(session,phase,status,reason,completed_ms) VALUES(?,'ENTRY','NO_TRADE','NEUTRAL_NIFTY',?)").bind(t.day,now).run();return;}
  const side=c.nifty_change_bps>=20?'BUY':'SELL',cash=(await row(db,'SELECT cash_paise FROM account WHERE id=1')).cash_paise,alloc=Math.floor(Math.min(cash,CAPITAL)/10);
  const top=await rows(db,'SELECT symbol,price_paise FROM quotes WHERE observed_ms BETWEEN ? AND ? ORDER BY cumulative_volume DESC,symbol ASC LIMIT 10',now-MAX_STALENESS,now+2000);
  for(const q of top){const qty=Math.floor((alloc*995/1000)/q.price_paise);await strategyOrder(db,t.day,'ENTRY',q.symbol,side,qty,now);}
  const filled=await row(db,"SELECT COUNT(*) AS n FROM orders WHERE kind='ENTRY' AND client_key LIKE ? AND status='FILLED'",`${t.day}-ENTRY-%`);
  const actual=filled?.n||0;
  await db.prepare("INSERT OR IGNORE INTO runs(session,phase,status,reason,completed_ms) VALUES(?,'ENTRY',?,?,?)")
   .bind(t.day,actual===10?'EXECUTED':'PARTIAL',actual===10?null:`FILLED_${actual}_OF_10`,now).run();
 }
 if(t.minute>=915){
  const limit=t.minute===915?30:4;
  const positions=await rows(db,`SELECT p.symbol,p.qty FROM positions p LEFT JOIN quotes q ON q.symbol=p.symbol
   WHERE p.intraday=1 AND p.qty!=0 ORDER BY q.observed_ms DESC,p.symbol LIMIT ?`,limit);
  for(const p of positions)await strategyOrder(db,t.day,'EXIT',p.symbol,p.qty>0?'SELL':'BUY',Math.abs(p.qty),now);
  const unresolved=await row(db,'SELECT 1 FROM positions WHERE intraday=1 AND qty!=0 LIMIT 1');
  if(unresolved){
   await db.prepare("INSERT OR IGNORE INTO runs(session,phase,status,reason,completed_ms) VALUES(?,'EXIT','PARTIAL','UNRESOLVED_POSITIONS',?)").bind(t.day,now).run();
  }else if(t.minute===915){
   await db.prepare("INSERT OR IGNORE INTO runs(session,phase,status,completed_ms) VALUES(?,'EXIT','EXECUTED',?)").bind(t.day,now).run();
  }else{
   await db.prepare("UPDATE runs SET status='LATE_EXECUTED',reason='LATE_AFTER_STALE_QUOTE',completed_ms=? WHERE session=? AND phase='EXIT' AND status='PARTIAL'").bind(now,t.day).run();
  }
 }
}
async function stops(db,now){
 if(!session(now))return;
 // One D1 query screens every stop against fresh quotes, rather than doing
 // one select for positions plus one D1 read for every held symbol.
 const hits=await rows(db,`SELECT p.symbol,p.qty FROM positions p
 JOIN quotes q ON q.symbol=p.symbol WHERE p.intraday=1 AND p.qty!=0
 AND p.entry_paise IS NOT NULL AND q.exchange_open=1
 AND q.observed_ms BETWEEN ? AND ?
 AND ((p.qty>0 AND q.price_paise*100<=p.entry_paise*98)
   OR (p.qty<0 AND q.price_paise*100>=p.entry_paise*102))`,now-MAX_STALENESS,now+2000);
 for(const p of hits)await strategyOrder(db,ist(now).day,'STOP',p.symbol,
   p.qty>0?'SELL':'BUY',Math.abs(p.qty),now);
}
// Upstox official read-only quote collector is opt-in and cannot send orders.
// The Cron feed is entirely server-side, independent of owner's Mac/browser.
async function sourceTick(env,now=Date.now(),collectFull=collectMisSnapshot,collectWatched=collectWatchedQuotes,clock=()=>Date.now()){
 if(env.UPSTOX_FEED_ENABLED!=='true'||typeof env.UPSTOX_ANALYTICS_TOKEN!=='string'||env.UPSTOX_ANALYTICS_TOKEN.length<100||
    env.FEED_SOURCE_ID!=='UPSTOX_ANALYTICS_READONLY_V3'||!session(now))return {sourceEnabled:false};
 const d=env.DB,t=ist(now);
 // At 09:40 fetch all official NSE MIS stocks in multiple 500-instrument
 // requests plus Nifty 50. Do not rank fabricated or partial universes.
 // Archive the full dated roster even while the retired paper entry rule is off.
 // The strategy gate is enforced separately by strategyPhases before any fill.
 if(t.minute===580){
  if(await row(d,'SELECT 1 FROM coverage WHERE session=?',t.day))return {sourceEnabled:true,quotes:0,kind:'ALREADY_SNAPSHOTTED'};
  const full=await collectFull(env,now);
  await archiveLiveMisIdentity(env,t.day,full,clock);
  await ingest(d,full,clock(),env.FEED_SOURCE_ID);
  return {sourceEnabled:true,quotes:full.quotes.length,kind:'FULL_MIS'};
 }
 // Audit the committed identity in a separate minute, keeping the expensive
 // 09:40 full-universe invocation inside its existing Free CPU budget.
 if(t.minute===581){
  const coverage=await row(d,'SELECT eligible_count FROM coverage WHERE session=?',t.day);
  if(coverage){
   const persisted=await row(d,'SELECT COUNT(*) AS n,COUNT(instrument_key) AS keyed,COUNT(DISTINCT instrument_key) AS distinct_keys FROM entry_snapshots WHERE session=?',t.day);
   if(persisted?.n!==coverage.eligible_count)throw Error('full-universe persisted instrument identity mismatch');
   if(persisted.keyed!==persisted.n||persisted.distinct_keys!==persisted.n){
    const top=await topVolumeRoster(env,t.day);
    await log(d,now,'IDENTITY_SIDECAR',top[0].identityEvidence).run();
   }
  }
 }
 // During the remainder of a session request only watched positions and
 // orders coming due soon (<=30), keeping D1 Free writes well below quota.
 const watch=await rows(d,`SELECT DISTINCT symbol FROM (
 SELECT symbol FROM positions WHERE qty!=0
 UNION ALL SELECT symbol FROM orders WHERE status='QUEUED' AND kind='MANUAL' AND due_ms BETWEEN ? AND ?
 UNION ALL SELECT symbol FROM orders WHERE status='QUEUED' AND kind='PRICE_TRIGGER' AND due_ms<=? AND expires_ms>=?
 ) ORDER BY symbol LIMIT 31`,now-90000,now+90000,now,now);
 if(watch.length>30)throw Error('UPSTOX_COLLECTOR_BLOCKED: more than 30 risk symbols');
 if(!watch.length)return {sourceEnabled:true,quotes:0,kind:'IDLE'};
 const recent=await collectWatched(env,watch.map(x=>x.symbol),now);
 if(recent.quotes.length)await ingest(d,recent,clock(),env.FEED_SOURCE_ID);
 return {sourceEnabled:true,quotes:recent.quotes.length,kind:'WATCHED'};
}
async function tick(env,now=Date.now()){
 const db=env.DB;if(!db)throw Error('D1 binding missing');
 // Protect the 50-query Workers Free ceiling: stop/exit/entry work takes
 // priority over a large owner-submitted manual queue. Backlog may be SKIPPED
 // later; it must never be silently filled from historical quotes.
 const minute=ist(now).minute;
 const riskOpen=await row(db,'SELECT 1 FROM positions WHERE intraday=1 AND qty!=0 LIMIT 1');
 const queueLimit=(minute===580||minute===915)?1:(riskOpen?2:12);
 const pending=await rows(db,`SELECT o.* FROM orders o LEFT JOIN quotes q ON q.symbol=o.symbol
 WHERE o.status='QUEUED' AND o.due_ms<=? AND (o.kind!='PRICE_TRIGGER' OR o.expires_ms<?
 OR (q.exchange_open=1 AND q.observed_ms BETWEEN ? AND ? AND
 ((o.trigger_condition='AT_OR_ABOVE' AND q.price_paise>=o.trigger_price_paise) OR
 (o.trigger_condition='AT_OR_BELOW' AND q.price_paise<=o.trigger_price_paise))))
 ORDER BY CASE WHEN o.kind='PRICE_TRIGGER' THEN 1 ELSE 0 END,o.due_ms,o.id LIMIT ?`,now,now,now-MAX_STALENESS,now+2000,queueLimit);
for(const o of pending){
 if(o.kind==='PRICE_TRIGGER'){
  if(now>o.expires_ms)await skip(db,o,now,'TRIGGER_EXPIRED');
  else if(session(now))await fill(db,o,now);
  continue;
 }
 if(now-o.due_ms>MAX_DELAY)await skip(db,o,now,'SCHEDULE_MISSED_NO_BACKFILL');
 else if(!session(now))await skip(db,o,now,'MARKET_CLOSED');
 else await fill(db,o,now);
}
await stops(db,now);const enabled=(await row(db,"SELECT value FROM settings WHERE key='strategy_enabled'"))?.value==='1';await strategyPhases(db,now,enabled);const t=ist(now);
if(t.weekday&&t.minute>580&&enabled)await db.prepare("INSERT OR IGNORE INTO runs(session,phase,status,reason,completed_ms) VALUES(?,'ENTRY','SKIPPED','MISSED_OR_UNVERIFIED_COVERAGE',?)").bind(t.day,now).run();
if(t.weekday&&t.minute>915&&await row(db,'SELECT 1 FROM positions WHERE intraday=1 AND qty!=0'))await db.prepare("INSERT OR IGNORE INTO runs(session,phase,status,reason,completed_ms) VALUES(?,'EXIT','PARTIAL','UNRESOLVED_POSITIONS',?)").bind(t.day,now).run();
return {processed:pending.length,strategy_enabled:enabled,realOrdersEnabled:false};}
function safeDiagnostic(error){
 const type=typeof error?.name==='string'&&/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(error.name)?error.name:'Error';
 // Only our collector/adapter sets this field. Never log arbitrary fetch or D1 errors.
 const detail=typeof error?.atlasDiagnostic==='string'?error.atlasDiagnostic:'';
 const safe=/^[A-Za-z0-9][A-Za-z0-9 ,.<>=-]{0,119}$/.test(detail)?detail:'[unclassified]';
 return {type,message:safe};
}
async function captureMinuteWithDiagnostic(env,scheduledTime){
 try{
  await captureScheduledMinute(env,scheduledTime);
 }catch(error){
  const diagnostic=safeDiagnostic(error);
  console.error('read-only live minute receipt unavailable:',diagnostic.type,diagnostic.message);
  try{
   await log(env.DB,Date.now(),'LIVE_MINUTE_CAPTURE_FAILED',diagnostic.message).run();
  }catch{ /* The invocation log still contains the diagnostic. */ }
 }
}
async function evaluateMissingForwardWindow(env, scheduledTime, now){
 const slot=ist(scheduledTime);
 if(slot.minute<596 || slot.minute>906 || slot.minute%5!==1 ||
    Math.floor(now/60000)!==Math.floor(scheduledTime/60000))return;
 const windowEnd=scheduledTime-scheduledTime%60000-120000;
 const existing=await env.HISTORY_DB.prepare(
  'SELECT status FROM live_x_runs WHERE source_date=? AND window_end_ms=?'
 ).bind(slot.day,windowEnd).first();
 if(!existing)await runForwardX(env,scheduledTime);
}
export const testing={evaluateMissingForwardWindow,ist,session,parseDate,tick,schedule,ingest,overview,daybook,dataAvailability,strategyPhases,fill,sourceTick,safeDiagnostic};
export default {
 async fetch(req,env){const path=new URL(req.url).pathname,now=Date.now();if(path==='/healthz')return reply({mode:'PAPER_ONLY',service:'atlas-free-cloud-paper',
 realOrdersEnabled:false,backendConnected:Boolean(env.DB),
 configured:Boolean(env.DB&&typeof env.OWNER_TOKEN==='string'&&env.OWNER_TOKEN.length>=32&&env.FEED_SOURCE_ID==='UPSTOX_ANALYTICS_READONLY_V3'&&env.UPSTOX_FEED_ENABLED==='true'&&typeof env.UPSTOX_ANALYTICS_TOKEN==='string'&&env.UPSTOX_ANALYTICS_TOKEN.length>=100),
 feedSourceConfigured:Boolean(env.FEED_SOURCE_ID==='UPSTOX_ANALYTICS_READONLY_V3'&&env.UPSTOX_FEED_ENABLED==='true'&&typeof env.UPSTOX_ANALYTICS_TOKEN==='string'&&env.UPSTOX_ANALYTICS_TOKEN.length>=100)});if(!env.DB)return reply({error:'D1_NOT_CONNECTED'},503);
 const actions={'/api/cloud-paper/context-source-check':'GET','/api/cloud-paper/supplemental-source':'GET','/api/cloud-paper/session':'SESSION','/api/cloud-paper/home-market':'GET','/api/cloud-paper/state':'GET','/api/cloud-paper/daybook':'GET','/api/cloud-paper/data-availability':'GET','/api/cloud-paper/market-replay':'GET','/api/cloud-paper/live-minute-status':'GET','/api/cloud-paper/forward-x-journal':'GET','/api/cloud-paper/strategy-journal':'GET','/api/cloud-paper/top-volume-history':'GET','/api/cloud-paper/nifty-opening':'GET','/api/cloud-paper/nse-eod-top':'GET','/api/cloud-paper/nifty-source-check':'GET','/api/cloud-paper/nifty-ohlc-check':'GET','/api/cloud-paper/feed-check':'GET','/api/cloud-paper/mis-source-check':'GET','/api/cloud-paper/nse-source-check':'GET','/api/cloud-paper/nse-reference':'GET','/api/cloud-paper/history-pilot':'GET','/api/cloud-paper/history-cohort':'GET','/api/cloud-paper/history-backtest':'GET','/api/cloud-paper/seven-strategies':'GET','/api/cloud-paper/strategy-replay':'GET','/api/cloud-paper/daily-cohort':'GET','/api/cloud-paper/daily-source-check':'GET','/api/cloud-paper/etf-source-check':'GET','/api/cloud-paper/etf-daily':'GET','/api/cloud-paper/etf-raw-research':'GET','/api/cloud-paper/period-rank':'GET','/api/cloud-paper/recover-carryovers':'POST','/api/cloud-paper/paper-book-status':'GET','/api/cloud-paper/seven-accounts':'GET','/api/cloud-paper/orders':'POST','/api/cloud-paper/cancel':'POST','/api/cloud-paper/quotes':'POST'};
 if(path==='/api/cloud-paper/pin-enroll'||path==='/api/cloud-paper/pin-login'){
  if(req.method!=='POST')return reply({error:'METHOD_NOT_ALLOWED'},405);
  const enroll=path.endsWith('/pin-enroll');
  if(enroll&&!authorized(req,env.OWNER_TOKEN))return reply({error:'UNAUTHORIZED'},401);
  try{
   if(req.headers.get('content-type')?.split(';')[0]!=='application/json')return reply({error:'INVALID_PIN_REQUEST'},400);
   const raw=await req.text();if(raw.length>100)return reply({error:'INVALID_PIN_REQUEST'},400);
   const data=JSON.parse(raw);
   if(!validPin(data?.pin))return reply({error:'INVALID_PIN_REQUEST'},400);
   if(enroll)await enrollPin(env.DB,env.OWNER_TOKEN,data.pin);
   const secret=enroll?await pinSessionSecret(env.DB,env.OWNER_TOKEN):await verifyPin(env.DB,env.OWNER_TOKEN,data.pin);
   if(!secret)return reply({error:'PIN_DENIED_USE_RECOVERY'},401);
   const session=await createOwnerSession(secret,now);
   const result=reply({connected:true,mode:'PAPER_ONLY',realOrdersEnabled:false,expiresAt:session.expiresAt});
   result.headers.set('Set-Cookie',session.cookie);return result;
  }catch{return reply({error:'PIN_SERVICE_UNAVAILABLE'},503);}
 }
 if(!Object.hasOwn(actions,path))return reply({error:'NOT_FOUND'},404);
 async function readOnlyPinSecret(){
  if(!req.headers.get('Cookie')?.includes('atlas_owner_session='))return null;
  try{const secret=await pinSessionSecret(env.DB,env.OWNER_TOKEN);return secret&&await ownerSessionValid(req,secret,now)?secret:null;}catch{return null;}
 }
 if(path.endsWith('/session')){
  if(!['GET','POST','DELETE'].includes(req.method))return reply({error:'METHOD_NOT_ALLOWED'},405);
  if(req.method==='DELETE'){const result=reply({connected:false,realOrdersEnabled:false});result.headers.set('Set-Cookie',clearOwnerSession());return result;}
  const allowed=req.method==='POST'?authorized(req,env.OWNER_TOKEN):await ownerSessionValid(req,env.OWNER_TOKEN,now);
  const secret=allowed?env.OWNER_TOKEN:req.method==='GET'?await readOnlyPinSecret():null;
  if(!secret)return reply({error:'UNAUTHORIZED'},401);
  const session=await createOwnerSession(secret,now);
  const result=reply({connected:true,mode:'PAPER_ONLY',realOrdersEnabled:false,expiresAt:session.expiresAt});
  result.headers.set('Set-Cookie',session.cookie);return result;
 }
 if(req.method!==actions[path]&&!(path.endsWith('/history-pilot')&&req.method==='POST')&&!(path.endsWith('/history-cohort')&&req.method==='POST')&&!(path.endsWith('/daily-cohort')&&req.method==='POST')&&!(path.endsWith('/nse-reference')&&req.method==='POST')&&!(path.endsWith('/etf-daily')&&req.method==='POST')&&!(path.endsWith('/etf-raw-research')&&req.method==='POST'))return reply({error:'METHOD_NOT_ALLOWED'},405);
 const allowed=path.endsWith('/quotes')?authorized(req,env.FEED_TOKEN):
  authorized(req,env.OWNER_TOKEN)||await ownerSessionValid(req,env.OWNER_TOKEN,now)||(req.method==='GET'&&Boolean(await readOnlyPinSecret()));
 if(!allowed)return reply({error:'UNAUTHORIZED'},401);
 try {if(path.endsWith('/home-market'))return reply(await homeMarketQuotes(env,now));
 if(path.endsWith('/state'))return reply(await overview(env.DB,now));
 if(path.endsWith('/daybook'))return reply(await daybook(env.DB,new URL(req.url).searchParams.get('day')||ist(now).day,now));
 if(path.endsWith('/data-availability'))return reply(await dataAvailability(env));
 if(path.endsWith('/market-replay')){const q=new URL(req.url).searchParams;return reply(await readMarketReplay(env,{day:q.get('day'),symbol:q.get('symbol')}));}
 if(path.endsWith('/live-minute-status'))return reply(await readLiveMinuteStatus(env,new URL(req.url).searchParams.get('day')||ist(now).day));
 if(path.endsWith('/forward-x-journal'))return reply(await readForwardX(env,new URL(req.url).searchParams.get('day')||ist(now).day));
 if(path.endsWith('/context-source-check')){const q=new URL(req.url).searchParams;return reply(q.get('kind')==='period'?await probePeriodSource(env,q.get('day')||ist(now).day):await probeExtraSource(env,q.get('kind'),q.get('day')||ist(now).day,Number(q.get('slot')||0)));}
  if(path.endsWith('/supplemental-source')){const q=new URL(req.url).searchParams;return reply(await probeSupplemental(env,q.get('kind'),q.get('day')||ist(now).day));}
 if(path.endsWith('/strategy-journal')){const q=new URL(req.url).searchParams;return reply(await readStrategyJournal(env,{day:q.get('day')||ist(now).day,strategyId:q.get('strategy')}));}
 if(path.endsWith('/top-volume-history'))return reply(await readTopVolumeHistory(env,new URL(req.url).searchParams.get('day')));
 if(path.endsWith('/nifty-opening'))return reply(await readNiftyOpening(env,new URL(req.url).searchParams.get('day')));
 if(path.endsWith('/nse-eod-top'))return reply(await readNseEodTop(env,new URL(req.url).searchParams.get('day')));
 if(path.endsWith('/nifty-source-check'))return reply(await verifyNiftyHistoricalSource(env,new URL(req.url).searchParams.get('day')));
 if(path.endsWith('/nifty-ohlc-check'))return reply(await verifyNiftyOhlcSource(env));
 if(path.endsWith('/feed-check'))return reply(await verifyAnalyticsFeed(env));
 if(path.endsWith('/mis-source-check'))return reply(await verifyMisSourceReachability(new URL(req.url).searchParams.get('profile')||'plain'));
 if(path.endsWith('/nse-source-check'))return reply(await verifyNseSourceReachability(new URL(req.url).searchParams.get('kind')));
 if(path.endsWith('/nse-reference')){const query=req.method==='POST'?await readBody(req):Object.fromEntries(new URL(req.url).searchParams);return reply(req.method==='POST'?await archiveNseReference(env,query):await verifyNseReference(env,query.day,query.kind));}
 if(path.endsWith('/history-pilot'))return reply(req.method==='POST'?await archiveHistoryPilot(env):await readHistoryPilot(env));
 if(path.endsWith('/history-cohort'))return reply(req.method==='POST'?await archiveHistoryCohort(env,await readBody(req)):await readHistoryCohort(env,new URL(req.url).searchParams.get('day')));
 if(path.endsWith('/history-backtest'))return reply(await readCohortBacktest(env,new URL(req.url).searchParams.get('day')));
 if(path.endsWith('/seven-strategies'))return reply(sevenStrategyCatalog());
 if(path.endsWith('/strategy-replay')){const q=new URL(req.url).searchParams;return reply(await readIntradayStrategyReplay(env,{day:q.get('day'),symbol:q.get('symbol'),strategyId:q.get('strategy')}));}
 if(path.endsWith('/daily-cohort'))return reply(req.method==='POST'?await archiveDailyCohort(env,await readBody(req)):await readDailyCohort(env,new URL(req.url).searchParams.get('day')));
 if(path.endsWith('/daily-source-check')){const q=new URL(req.url).searchParams;return reply(await verifyDailySource(env,{day:q.get('day'),symbol:q.get('symbol'),kind:q.get('kind')}));}
 if(path.endsWith('/etf-source-check')){const q=new URL(req.url).searchParams;return reply(await verifyEtfSource(env,{day:q.get('day'),symbol:q.get('symbol'),kind:q.get('kind')}));}
 if(path.endsWith('/etf-daily')){const q=req.method==='POST'?await readBody(req):Object.fromEntries(new URL(req.url).searchParams);
  return reply(req.method==='POST'?await archiveEtfDaily(env,q):await readEtfDaily(env,q.day,q.symbol));}
 if(path.endsWith('/etf-raw-research')){const day=req.method==='POST'?(await readBody(req)).day:new URL(req.url).searchParams.get('day');
  return reply(req.method==='POST'?await runRawEtfResearch(env,day):await readRawEtfResearch(env,day));}
 if(path.endsWith('/period-rank')){const q=new URL(req.url).searchParams;return reply(await readFastPeriodRank(env,{sourceDay:q.get('source_day'),asOfDay:q.get('as_of_day'),strategyId:q.get('strategy')}));}
 if(path.endsWith('/recover-carryovers')){
  if(!session(now))return reply({error:'MARKET_CLOSED',realOrdersEnabled:false},409);
  if((await req.text()).length>2)return reply({error:'RECOVERY_TAKES_NO_PARAMETERS'},400);
  return reply(await requestCarryoverRecovery(env,now));
 }
 if(path.endsWith('/paper-book-status'))return reply(await readSevenBookStatus(env));
 if(path.endsWith('/seven-accounts'))return reply(await listSevenAccounts(env.DB));
 const p=await readBody(req);
 if(path.endsWith('/orders'))return reply(await schedule(env.DB,p,now));if(path.endsWith('/cancel'))return reply(await cancel(env.DB,p.id,now));return reply(await ingest(env.DB,p,now,env.FEED_SOURCE_ID));
 }catch(e){if(typeof e?.atlasDiagnostic==='string'){
  const d=safeDiagnostic(e);
  console.error('paper worker source error:',d.type,d.message);
  return reply({error:'PAPER_SERVICE_UNAVAILABLE',diagnostic:d.message},503);
 }
 if(e instanceof SyntaxError||/(invalid|required|stale|conflict|capacity|cancellable|timestamp|JSON|timezone|schedule|source|body|boolean)/i.test(e?.message||''))return reply({error:String(e.message).slice(0,140)},400);
 console.error('paper worker error:',e?.name);return reply({error:'PAPER_SERVICE_UNAVAILABLE'},503);}
 },
  async scheduled(event,env,ctx){ctx.waitUntil((async()=>{
   // The reference collector can archive the previous session on a closed day.
   const scheduledDay=ist(event.scheduledTime);
   if(event.cron!=='0-6 2,3 * * 1-5' && nseDayClosure(scheduledDay.day,!scheduledDay.weekday))return;
   if(event.cron==='1-56/5,45 4-9 * * 1-5'||event.cron==='1-56/5 4-9 * * 1-5'){
    if(ist(event.scheduledTime).minute===581||ist(event.scheduledTime).minute===915){
     await captureMinuteWithDiagnostic(env,event.scheduledTime);
    }else if(ist(event.scheduledTime).minute%5===1&&ist(event.scheduledTime).minute>=596&&ist(event.scheduledTime).minute<=906)try{await runForwardX(env,event.scheduledTime)}catch(e){const d=safeDiagnostic(e);console.error('read-only forward X signal unavailable:',d.type,d.message)}
    return;
   }
   if(event.cron==='0-6 2,3 * * 1-5'){
    try{await scheduledNseReferenceStep(env,event.scheduledTime)}catch(e){const d=safeDiagnostic(e);console.error('private NSE reference archive unavailable:',d.type,d.message)}
    return;
   }
   if(event.cron==='0-9,12-21 4,11,12,13 * * 1-5'||event.cron==='0-9 11,12,13 * * 1-5'){
    const date=new Date(event.scheduledTime);
    if(date.getUTCHours()===4){
     if(date.getUTCMinutes()>=12&&date.getUTCMinutes()<=21)try{await collectXtremeContext(env,ist(Date.now()).day,date.getUTCMinutes()-12);}catch(e){const d=safeDiagnostic(e);console.error('Xtreme context unavailable:',d.type,d.message)}
     return;
    }
    if(date.getUTCMinutes()>9)return;
    if(date.getUTCHours()===12){
      try{await scheduledDailyCohortStep(env,event.scheduledTime)}catch(e){const d=safeDiagnostic(e);console.error('read-only daily cohort unavailable:',d.type,d.message)}
    }else{
      try{if(new Date(event.scheduledTime).getUTCHours()===13)await archiveTopVolumeStep(env,event.scheduledTime);
       else await archiveScheduledCohortStep(env,event.scheduledTime)}catch(e){const d=safeDiagnostic(e);console.error('read-only minute archive unavailable:',d.type,d.message)}
    }
    return;
   }
   const actualNow=Date.now(),minute=ist(actualNow).minute;
   if(ist(actualNow).weekday&&(minute===480||minute===481||minute===1120||minute===1121)){
    const target=minute<600?new Date(actualNow+19800000-86400000).toISOString().slice(0,10):ist(actualNow).day;
    const symbol=minute%2===0?'NIFTYBEES':'GOLDBEES';
    try{await archiveEtfDaily(env,{day:target,symbol})}catch(e){const d=safeDiagnostic(e);console.error('private ETF daily receipt unavailable:',d.type,d.message)}
    return;
   }
   if(ist(actualNow).weekday&&(minute===482||minute===1122)){
    const target=minute<600?new Date(actualNow+19800000-86400000).toISOString().slice(0,10):ist(actualNow).day;
    try{await runRawEtfResearch(env,target)}catch(e){const d=safeDiagnostic(e);console.error('private raw ETF research unavailable:',d.type,d.message)}
    return;
   }
   if(ist(actualNow).weekday&&minute===483){try{await collectPeriodCalendar(env,ist(actualNow).day);}catch(e){const d=safeDiagnostic(e);console.error('period calendar unavailable:',d.type,d.message)}return;}
   if(session(actualNow)&&(minute===556||minute===570)){
    try{await archiveNiftyLiveOhlc(env,actualNow)}catch(e){const d=safeDiagnostic(e);console.error('read-only Nifty OHLC receipt unavailable:',d.type,d.message)}
   }
   if(ist(actualNow).weekday&&(minute===390||minute===570)){try{await archiveSupplemental(env,'gift',ist(actualNow).day);}catch(e){const d=safeDiagnostic(e);console.error('GIFT candidate receipt unavailable:',d.type,d.message)}}
   if(session(actualNow)&&(minute===574||minute===575)){try{await collectGiftOpening(env,ist(actualNow).day);}catch(e){const d=safeDiagnostic(e);console.error('GIFT opening context unavailable:',d.type,d.message)}}
   if(session(actualNow)&&minute>=556&&minute<=569){try{await runPeriodForward(env,ist(actualNow).day,actualNow);}catch(e){const d=safeDiagnostic(e);console.error('period decision unavailable:',d.type,d.message)}}
   // Give intraday 15:15 liquidation first claim on Free-plan CPU.
   if(session(actualNow)&&minute>=885&&minute<=929){
    try{
     const outcome=await tickAllForward(env,actualNow);
     if(minute===915){
      const counts=outcome.results.map(r=>[r.strategyId,r.status,r.fills||0,r.exits||0]);
      console.log('scheduled paper exit reconciliation',JSON.stringify({scheduledTime:event.scheduledTime,results:counts}));
      await log(env.DB,Date.now(),'SCHEDULED_EXIT_CHECK', JSON.stringify({
       scheduledTime:event.scheduledTime, fills:outcome.results.reduce((n,r)=>n+(r.fills||0),0),
       errors:outcome.results.filter(r=>r.status==='ERROR').length
      })).run();
     }
    }catch(e){const d=safeDiagnostic(e);console.error('seven paper risk exit unavailable:',d.type,d.message)}
   }
   // Capture before legacy work, using the actual request time rather than an older Cron timestamp.
   if(session(actualNow)&&minute>=581&&minute<=915){
    await captureMinuteWithDiagnostic(env,event.scheduledTime);
   }
   if(event.cron==='* * * * *' && session(actualNow)){
    try{await evaluateMissingForwardWindow(env,event.scheduledTime,Date.now())}
    catch(e){
     const d=safeDiagnostic(e);
     console.error('scheduled decision fallback unavailable:',d.type,d.message);
     try{await log(env.DB,Date.now(),'FORWARD_WINDOW_CHECK_FAILED',d.message).run()}catch{}
    }
   }
   if(session(actualNow)&&(minute===584||minute>=604&&minute%15===4)&&minute<885){try{await archiveSupplemental(env,'news',ist(actualNow).day);}catch(e){const d=safeDiagnostic(e);console.error('news candidate receipt unavailable:',d.type,d.message)}}
   try{await sourceTick(env);}catch(e){const d=safeDiagnostic(e);console.error('read-only Upstox feed unavailable:',d.type,d.message)}
   try{await tick(env)}catch(e){const d=safeDiagnostic(e);console.error('legacy paper tick unavailable:',d.type,d.message)}
   // The five-minute source decision runs in another Cron invocation. Queue
   // paper intent on the following minute; a later fresh book alone can fill.
   if(session(actualNow)&&minute>=555&&minute<580){
    try{await tickAllForward(env,actualNow)}catch(e){const d=safeDiagnostic(e);console.error('seven paper carryover recovery unavailable:',d.type,d.message)}
   }else if(session(actualNow)&&minute>=597&&minute<=884){
    if(minute%5===2||minute%5===3){
     const day=ist(actualNow).day,windowEnd=actualNow-actualNow%60000-180000-(minute%5===3?60000:0);
     for(const strategyId of ['scalpstorm_x','vwap_precision',...EXTRA_INTRADAY])try{await queueForwardStrategy(env,strategyId,day,windowEnd,actualNow);}catch(e){const d=safeDiagnostic(e);console.error('seven paper signal queue unavailable:',strategyId,d.type,d.message)}
    }
    try{await tickAllForward(env,actualNow)}catch(e){const d=safeDiagnostic(e);console.error('seven paper virtual settlement unavailable:',d.type,d.message)}
   }
   if(session(actualNow)&&minute>=582&&minute<=601){
    try{await captureOpeningSeed(env,event.scheduledTime)}catch(e){const d=safeDiagnostic(e);console.error('read-only opening seed unavailable:',d.type,d.message)}
   }
  })().catch(e=>console.error('scheduled paper tick error:',e?.name)));},
};
