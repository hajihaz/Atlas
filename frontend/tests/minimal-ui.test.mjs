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
