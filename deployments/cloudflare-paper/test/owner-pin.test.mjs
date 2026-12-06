import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../src/index.js';
const token='test-owner-'+ 'x'.repeat(48);
function db(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(readFileSync(new URL('../owner-pin.sql',import.meta.url),'utf8'));
 return {sqlite,prepare(sql){let args=[];const q=sqlite.prepare(sql);const obj={bind(...a){args=a;return obj},async first(){return q.get(...args)||null},async run(){return {meta:{changes:Number(q.run(...args).changes)}}}};return obj}};
}
function call(env,path,method='GET',body,headers={}){
 return worker.fetch(new Request('https://paper.example/api/cloud-paper/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})}),env);
}
test('recovery-only enrollment, persistent lockout, reset, scoped session and no plaintext',async()=>{
 const DB=db(),env={DB,OWNER_TOKEN:token};
 const recovery={Authorization:'Bearer '+token};
 assert.equal((await call(env,'pin-enroll','POST',{pin:'123456'})).status,401);
 assert.equal((await call(env,'pin-enroll','POST',{pin:'12345'},recovery)).status,400);
 assert.equal((await call(env,'pin-login','POST',{pin:'123456'})).status,401);
 const enrolled=await call(env,'pin-enroll','POST',{pin:'123456'},recovery);
 assert.equal(enrolled.status,200);
 const original=enrolled.headers.get('set-cookie').split(';')[0];
 const stored=DB.sqlite.prepare('SELECT * FROM owner_pin').get();
 assert.equal(stored.verifier.length,64);assert.notEqual(stored.verifier,'123456');
 assert.equal((await call(env,'seven-strategies','GET',undefined,{Cookie:original})).status,200);
 assert.equal((await call(env,'orders','POST',{}, {Cookie:original})).status,401);
 assert.equal((await call(env,'pin-enroll','POST',{pin:'654321'},{Cookie:original})).status,401);
 const login=await call(env,'pin-login','POST',{pin:'123456'});assert.equal(login.status,200);
 const restored=await call(env,'session','GET',undefined,{Cookie:original});assert.equal(restored.status,200);
 assert.equal((await call(env,'orders','POST',{}, {Cookie:restored.headers.get('set-cookie').split(';')[0]})).status,401);
 const results=await Promise.all(Array.from({length:8},()=>call(env,'pin-login','POST',{pin:'000000'})));
 assert.ok(results.every(r=>r.status===401));
 assert.equal(DB.sqlite.prepare('SELECT attempts FROM owner_pin').get().attempts,5);
 assert.equal((await call(env,'pin-login','POST',{pin:'123456'})).status,401);
 assert.equal((await call(env,'pin-enroll','POST',{pin:'654321'},recovery)).status,200);
 assert.equal((await call(env,'seven-strategies','GET',undefined,{Cookie:original})).status,401);
 assert.equal((await call(env,'pin-login','POST',{pin:'654321'})).status,200);
});
