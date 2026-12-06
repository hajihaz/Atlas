const enc=new TextEncoder();
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const validSecret=s=>typeof s==='string'&&s.length>=32;
export const validPin=p=>typeof p==='string'&&/^\d{6}$/.test(p);
async function mac(secret,message){
 const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(message))));
}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
export async function enrollPin(db,secret,pin){
 if(!validSecret(secret)||!validPin(pin))throw Error('invalid PIN');
 const salt=hex(crypto.getRandomValues(new Uint8Array(32)));
 const verifier=await mac(secret,'atlas-owner-pin-v1:'+salt+':'+pin);
 await db.prepare('INSERT INTO owner_pin(id,salt,verifier,attempts) VALUES(1,?,?,0) ON CONFLICT(id) DO UPDATE SET salt=excluded.salt,verifier=excluded.verifier,attempts=0').bind(salt,verifier).run();
}
export async function pinSessionSecret(db,secret){
 if(!validSecret(secret))return null;
 const r=await db.prepare('SELECT salt FROM owner_pin WHERE id=1').first();
 return r?mac(secret,'atlas-read-only-pin-session-v1:'+r.salt):null;
}
export async function verifyPin(db,secret,pin){
 if(!validSecret(secret)||!validPin(pin))return null;
 // D1 reserves each guess atomically across all callers; only recovery can unlock five failures.
 const r=await db.prepare('UPDATE owner_pin SET attempts=attempts+1 WHERE id=1 AND attempts<5 RETURNING salt,verifier').first();
 if(!r||!equal(r.verifier,await mac(secret,'atlas-owner-pin-v1:'+r.salt+':'+pin)))return null;
 const reset=await db.prepare('UPDATE owner_pin SET attempts=0 WHERE id=1 AND salt=?').bind(r.salt).run();
 if(reset.meta.changes!==1)return null;
 return mac(secret,'atlas-read-only-pin-session-v1:'+r.salt);
}
