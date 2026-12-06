import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const app=read('../src/App.tsx'),css=read('../src/minimal.css'),main=read('../src/main.tsx'),pin=read('../src/components/NsePaperAccounts.tsx');
test('minimal design is shared by all pages and preserves both themes',()=>{
 assert.ok(main.indexOf("import './minimal.css'")>main.indexOf("import './cloud-paper.css'"));
 for(const selector of ['.sidebar','.topbar','.panel','.real-hero','.ipo-page','.debate-chart','.research-chart','.owner-pin-form'])assert.ok(css.includes(selector),selector);
 for(const theme of ['light','dark'])assert.ok(css.includes('data-theme="'+theme+'"'));
 assert.match(css,/max-width:800px/);
});
test('all eleven navigation routes retain direct links and history navigation',()=>{
 for(const hash of ['overview','live','markets','ipo','strategies','research','scalpstorm','debate-x','paper','risk','audit'])assert.ok(app.includes("'#"+hash+"'"),hash);
 assert.match(app,/addEventListener\('hashchange'/);
 assert.match(app,/aria-current=\{page===id\?'page'/);
});
test('PIN presentation preserves password masking, recovery and same-origin submission',()=>{
 assert.match(pin,/pattern="\[0-9\]\{6\}"/);
 assert.match(pin,/type=\{show\?'text':'password'\}/);
 assert.match(pin,/mode==='enroll'&&pin!==confirm/);
 assert.match(pin,/credentials:'same-origin'/);
 assert.match(pin,/pin-enroll/);
 assert.match(pin,/pin-login/);
});
test('approved Atlas identity uses one scalable mark and a data-backed overview',()=>{
 const chart=read('../src/components/OverviewPaperChart.tsx'),hero=read('../src/components/RealMarketPage.tsx'),mark=read('../public/atlas-mark.svg');
 assert.match(app,/src="\/atlas-mark\.svg"/);
 assert.match(mark,/viewBox="0 0 100 100"/);
 assert.equal(mark,read('../public/favicon.svg'));
 assert.match(hero,/OverviewPaperChart openPaper=/);
 assert.match(chart,/buildCloudPaperSummary\(await response\.json\(\)\)/);
 assert.match(chart,/d\.lastEquityINR!==null/);
 assert.match(chart,/points\.length>=2/);
 assert.match(chart,/Historical snapshot · not live/);
 assert.match(chart,/row\?\.observedWinRatePct==null/);
 assert.doesNotMatch(chart,/Math\.random|1000000|62\.7/);
});
test('legacy hero colors no longer override accessible control pairs',()=>{
 const real=read('../src/real.css'),premium=read('../src/premium.css');
 assert.doesNotMatch(real,/color:#12352b!important/);
 assert.doesNotMatch(premium,/color:#d0f0e5!important/);
 assert.match(css,/\.app-shell \.real-hero \.primary-button/);
 assert.match(css,/background:var\(--atlas-button\);color:var\(--atlas-button-text\)/);
 assert.match(css,/background:var\(--pm-surface\);color:var\(--atlas-secondary-ink\)/);
 assert.match(css,/\.real-market-root \.real-hero\{[^}]*background:transparent/);
});
test('overview chart orders recorded dates and provides a readable nonzero axis range',()=>{
 const chart=read('../src/components/OverviewPaperChart.tsx');
 assert.match(chart,/\.sort\(\(a,b\)=>a\.date\.localeCompare\(b\.date\)\)/);
 assert.match(chart,/Math\.max\(1,Math\.abs\(high\)\*\.005/);
 assert.match(chart,/domain=\{domain\}/);
 assert.match(chart,/totalModeledPnlINR>0\?'positive':'neutral'/);
});
