
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {fileURLToPath,pathToFileURL} from 'node:url';
const isFixtureOnly=process.env.GORILLA_FIXTURE_ONLY==='1';
const realDB=isFixtureOnly?{}:await import(pathToFileURL(process.env.GORILLA_PRISMA_STAGE+'/account.mjs').href);
const {db,readProfile,walletAccount}=realDB;
const nostr=isFixtureOnly?null:await import(pathToFileURL(process.env.GORILLA_PRISMA_STAGE+'/node_modules/nostr-tools/lib/esm/index.js').href);
const fixtureKey=createHash('sha256').update('Gorilla disposable synthetic Nostr fixture only, never fund').digest();
const unknownKey=createHash('sha256').update('Gorilla different disposable Nostr fixture only').digest();
if(nostr)process.env.ALLOWED_PUBKEYS=nostr.getPublicKey(fixtureKey);

const sourceRoot=process.env.GORILLA_SOURCE;
assert(sourceRoot||isFixtureOnly,'full replay requires GORILLA_SOURCE');
const dir=process.env.GORILLA_REPLAY_ROOT??fileURLToPath(new URL('.',import.meta.url));
const sourceFile=(path,sha)=>({content:readFileSync(resolve(sourceRoot,path),'utf8'),sha});
const requirement=createRequire((process.env.GORILLA_PRISMA_STAGE??dir)+'/package.json');
const get=n=>readFileSync(dir+'/'+n), hash=b=>createHash('sha256').update(b).digest();
const h256=b=>hash(hash(b)), txhash=b=>Buffer.from(h256(b)).reverse().toString('hex');
const vector=JSON.parse(get('fixtures/commitments.json')).minimal_vector.profiles['P-U31'];
const transport=JSON.parse(get('fixtures/transport-Sjors.json'));
function reader(b) {
 let p=0;
 const bytes=n=>{assert(Number.isSafeInteger(n)&&n>=0&&p+n<=b.length);return b.subarray(p,(p+=n))};
 const compact=()=>{const k=bytes(1)[0];if(k<253)return k;
  const v=k===253?bytes(2).readUInt16LE():k===254?bytes(4).readUInt32LE():Number(bytes(8).readBigUInt64LE());
  assert(Number.isSafeInteger(v)&&v>=(k===253?253:k===254?65536:4294967296));return v;};
 return {b,bytes,compact,buf:()=>bytes(compact()),at:()=>p,remaining:()=>b.length-p};
}
function tx(r) {
 const version=r.bytes(4), extended=r.b[r.at()]===0&&r.b[r.at()+1]===1;
 if(extended)r.bytes(2);
 const start=r.at();
 const i=Array.from({length:r.compact()},()=>{const prev=Buffer.from(r.bytes(32)).reverse().toString('hex'),n=r.bytes(4).readUInt32LE();r.buf();r.bytes(4);return {prev,n}});
 const o=Array.from({length:r.compact()},()=>({amount:r.bytes(8).readBigUInt64LE(),script:r.buf().toString('hex')}));
 const end=r.at();
 if(extended)for(const _ of i)for(let n=r.compact();n;n--)r.buf();
 const lock=r.bytes(4);
 return {i,o,txid:txhash(Buffer.concat([version,r.b.subarray(start,end),lock]))};
}
if (process.env.GORILLA_FIXTURE_ONLY==='1') console.log('Checking only archival PSBT and block fixtures');
const blocks=get('fixtures/blocks.hex');
assert.equal(hash(blocks).toString('hex'),'cff3d3cba8c636213518d2eb6d5e86f28da9ace10ff16a2a0267bf3049c924b3');
let tip='', outpoint, hit=0, spent=0, height=0;
const target=transport.input.split(':')[0], index=0;
for(const line of blocks.toString().trim().split('\n')){
 const r=reader(Buffer.from(line,'hex')),hdr=r.bytes(80);
 if(height>0)assert.equal(Buffer.from(hdr.subarray(4,36)).reverse().toString('hex'),tip);
 tip=txhash(hdr); height++;
 for(let n=r.compact();n;n--){
  const t=tx(r);
  for(const v of t.i) if(v.prev===target&&v.n===index)spent++;
  if(t.txid===target){hit++;outpoint=t.o[index];}
 }
 assert.equal(r.remaining(),0);
}
assert.deepEqual([hit,spent,height,tip],[1,0,103,transport.tip]);
assert.deepEqual(outpoint,{amount:10001n,script:vector.spk});
function psbt(p){
 const r=reader(Buffer.from(p));
 assert.equal(r.bytes(5).toString('hex'),'70736274ff');
 const map=()=>{const m=new Map;while(true){const k=r.buf().toString('hex');if(!k)break;assert(!m.has(k));m.set(k,r.buf());}return m;};
 const g=map(),inCount=reader(g.get('04')),outCount=reader(g.get('05'));
 assert.equal(g.get('fb').readUInt32LE(),2);assert.equal(g.get('02').readInt32LE(),2);
 assert.equal(g.get('03').readUInt32LE(),0);
 assert.equal(inCount.compact(),1);assert.equal(outCount.compact(),1);
 assert.equal(inCount.remaining()+outCount.remaining(),0);
 const i=map(),o=map(); assert.equal(r.remaining(),0);
 assert(!i.has('08')&&!i.has('07'));
 const internal=reader(i.get('01'));
 const amount=internal.bytes(8).readBigUInt64LE(), script=internal.buf().toString('hex');
 assert.equal(internal.remaining(),0);
 const proof=Array.from(i.entries()).filter(([k])=>k.startsWith('15'));
 return {txid:Buffer.from(i.get('0e')).reverse().toString('hex'),vout:i.get('0f').readUInt32LE(),
   sequence:i.get('10').readUInt32LE(),amount,script,destination:o.get('04').toString('hex'),
   output:o.get('03').readBigUInt64LE(),proof};
}
const after=Buffer.from(transport.after,'base64'), selected=Buffer.from(get('fixtures/selected.hex').toString().trim(),'hex');
assert.equal(hash(after).toString('hex'),'d196c255570abf1d855e223e9d86b2f5749aeca3d1722000d68fa088dd059c5d');
const pending=psbt(after),chosen=psbt(selected);
assert.equal(chosen.proof.length,1);
assert.equal(chosen.proof[0][0],'15'+vector.recovery_control);
assert.equal(chosen.proof[0][1].toString('hex'),vector.recovery+'c2');
assert.deepEqual({...chosen,proof:[]},pending);
assert.equal(pending.txid,target); assert.equal(pending.vout,index);
assert.equal(pending.sequence,0xfffffffd);assert.equal(pending.output,9001n);
assert.equal(pending.destination,transport.output_spk);
assert.equal(pending.amount-pending.output,1000n);


if (process.env.GORILLA_FIXTURE_ONLY==='1') { console.log('PASS exact unsigned PSBT, recovery proof, funded 10,001-sat input and 103 linked blocks'); process.exit(0); }
const pinnedLib = {
 "lib/p2mr.ts":"c7a81257d5c4f302cfa9671931ed8d37b8e5cf96",
 "lib/server/sign-core.ts":"41f2db039cb2dbb6c7214d19218045a21329ab5d",
 "lib/shrincs.ts":"61592f80229141e925b5526ec7f2933b987edd06",
 "lib/tx.ts":"676ce359123d3655d6d7acc77b477f2b08d665e2",
 "lib/unified-sighash.ts":"6febf8775dbd7264388a786446608aadd99819a2",
 "lib/p521.ts":"dda3f68075da459483922f8ef34e102f371575da",
 "lib/chains.ts":"fd50c243ae16d42b4b219e9171263fa0425cb759"
};
const gitSha = s => createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const pkgModules=new Map();
const noOp=new vm.SyntheticModule([],function(){},{identifier:'server-only'});
async function pkgResolve(q,from) {
 if(q==='server-only') return noOp;
 if(q.startsWith('@/')||q.startsWith('.')) {
  const file=q.startsWith('@/')?q.slice(2)+'.ts':new URL(q,'file:///'+from).pathname.slice(1);
  const {content,sha}=sourceFile(file,pinnedLib[file]);
  assert.equal(gitSha(content),sha,'pinned '+file);
  if(!pkgModules.has(file))pkgModules.set(file,new vm.SourceTextModule(stripTypeScriptTypes(content,{mode:'transform'}),{identifier:file}));
  return pkgModules.get(file);
 }
 if(!pkgModules.has(q)) pkgModules.set(q,(async()=>{
   const native=await import(q.startsWith('node:')?q:pathToFileURL(requirement.resolve(q)).href);
   return new vm.SyntheticModule(Object.keys(native),function(){
     for(const key of Object.keys(native))this.setExport(key,native[key]);
   },{identifier:q});
 })());
 return pkgModules.get(q);
}
const nativeAdapter=new vm.SourceTextModule(get("crypto-adapter.mjs").toString(),{identifier:'crypto-adapter.mjs'});
await nativeAdapter.link((q,from)=>pkgResolve(q,from.identifier));
await nativeAdapter.evaluate();
const standard=await pkgResolve('@/lib/server/sign-core','entry');
await standard.link((q,from)=>pkgResolve(q,from.identifier));
await standard.evaluate();
const src=[sourceFile('app/api/sign/route.ts','8c2240876a6e52688a715cf80ef71922c5522dba'),
  sourceFile('lib/server/signer.ts','74e25b2459cce7ae0a243f05d884003e4e2d035d')];
for(const x of src) assert.equal(gitSha(x.content),x.sha);
const exactPatch = (s,a,b)=>{assert.equal(s.split(a).length,2);return s.replace(a,b)};
let signer=exactPatch(src[1].content,'SignError, signWith }','SignError, signWith, signWaystoneLabWith }');
signer=exactPatch(signer,'  const { p2mr, ...keys } = acct','  const { p2mr, waystoneLab, ...keys } = acct\n'+
`  if (waystoneLab != null) {
    if (waystoneLab.walletId !== walletId || waystoneLab.family !== familyOf(chain) ||
        waystoneLab.version !== 1 || waystoneLab.profile !== "lab-1/P-U31" ||
        chain !== "shrincs" || p2mrMode !== "stateless")
      throw new SignError("Invalid account-bound Waystone opt-in")
    if (!client.waystoneLab || !await client.waystoneLab.attestActivePrivateRegtest())
      throw new SignError("Missing private Waystone regtest attestation")
    return signWaystoneLabWith(chain, psbt, {
      ...keys, frozen: new Set(frozen.map(l => l.ref)),
      prevOut: (txid, vout) => client.waystoneLab!.getUnspentOutput(txid, vout),
    }, waystoneLab.approvedPayment, true)
  }`);
const modules = new Map();
const stub=(name,dict)=>modules.set(name,new vm.SyntheticModule(Object.keys(dict),function(){ for(const [k,v] of Object.entries(dict))this.setExport(k,v);},{identifier:name}));
const via=(name,ts)=>modules.set(name,new vm.SourceTextModule(stripTypeScriptTypes(ts,{mode:'transform'}),{identifier:name}));
via('route',src[0].content); via('@/lib/server/signer',signer);

const rpcEndpoint = new URL(process.env.WAYSTONE_REGTEST_RPC);
assert.equal(rpcEndpoint.protocol,'http:'); assert.equal(rpcEndpoint.hostname,'127.0.0.1');
assert.equal(rpcEndpoint.pathname,'/'); assert(!rpcEndpoint.username && !rpcEndpoint.password);
const token=process.env.WAYSTONE_REGTEST_TOKEN;
assert(token?.length>0);
async function rpc(method,...params) {
 const allowed=new Set(['getblockchaininfo','getblockhash','getblockcount','getbestblockhash',
   'getdeploymentinfo','getconnectioncount','getpeerinfo','gettxout','getrawmempool','testmempoolaccept']);
 assert(allowed.has(method));
 const reply=await fetch(rpcEndpoint,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(10000)});
 assert(reply.ok);const data=await reply.json();assert(!data.error,method);return data.result;
}
async function currentState() {
 const [chain,blockcount,tipHash,deployment,peers,peerInfo,pool,prev]=await Promise.all([
 rpc('getblockchaininfo'), rpc('getblockcount'), rpc('getbestblockhash'), rpc('getdeploymentinfo'),
 rpc('getconnectioncount'),rpc('getpeerinfo'),rpc('getrawmempool'),rpc('gettxout',target,index,true)]);
 assert.equal(chain.chain,'regtest');assert.equal(blockcount,103);assert.equal(tipHash,transport.tip);
 assert.equal(deployment.deployments.waystone.active,true);
 assert.equal(peers,0);assert.deepEqual(peerInfo,[]);assert.deepEqual(pool,[]);
 assert(prev);assert.equal(BigInt(Math.round(prev.value*1e8)),outpoint.amount);
 assert.equal(prev.scriptPubKey.hex,outpoint.script);
 return {height:blockcount,tip:tipHash,active:true,peers,pool,coin:prev.scriptPubKey.hex};
}
const beforeLive=await currentState();
const restored=await readProfile('lab','shrincs');
assert(restored);const found=await rpc('gettxout',restored.txid,restored.vout,true);
assert(found&&BigInt(Math.round(found.value*1e8))===BigInt(restored.amount)&&found.scriptPubKey.hex===restored.script);
assert.equal(await readProfile('stock','shrincs'),null);
console.log(JSON.stringify({phase:'fresh wallet reopen',pid:process.pid,discovery:restored.txid+':'+restored.vout,sat:restored.amount}));


const authSource=sourceFile('lib/server/auth.ts','b24416133c909dddbaef9c925c456c45568aa31b');
const authConfigSource=sourceFile('lib/server/config.ts','ca1abab1f22152c93b51a7e38feddafb92385b47');
assert.equal(gitSha(authSource.content),authSource.sha);
assert.equal(gitSha(authConfigSource.content),authConfigSource.sha);
const log=[]; const id='lab'; const oldTx='5b9719b5c5b380fcbb791a86856c0df286351bfb0858321d6606837d11486437';

const out=outpoint;
let attest=true, rowId=id, version=1;
const {WalletError,WrongPasswordError}=realDB;
class ChainInactiveError extends Error {}
class PlanError extends Error {}
const {SignError,signWith:stockSignWith}=standard.namespace;
stub('server-only',{});
stub('@scure/base',{base64:{decode:s=>Uint8Array.from(Buffer.from(s,'base64'))}});
stub('@noble/hashes/utils.js',{bytesToHex:b=>Buffer.from(b).toString('hex')});

via('@/lib/server/auth',authSource.content);
via('@/lib/server/config',authConfigSource.content);
stub('nostr-tools',{nip19:nostr.nip19,nip98:nostr.nip98});
const chainsMod=await pkgResolve('@/lib/chains','entry');
if(chainsMod.status==='unlinked')await chainsMod.link((q,from)=>pkgResolve(q,from.identifier));
if(chainsMod.status==='linked')await chainsMod.evaluate();
stub('@/lib/server/wallets',{ WalletError, reserveShrincs:()=>{throw Error('counter must not be touched');},
  signingAccount:async (wallet,family,pw)=>{log.push(['account',wallet,family]);
   const obj=await walletAccount(wallet,family,pw);
   return obj;
  }
});
stub('@/lib/server/watcher',{ChainInactiveError, chainFor:async chain=>({chain, getTx:()=>{throw Error('lab must not use raw historical tx');},
  ...(chain==='shrincs'?{waystoneLab:{attestActivePrivateRegtest:async ()=>{log.push(['attest']);if(!attest)return false; await currentState();return true;},
   getUnspentOutput:async(txid,vout)=>{log.push(['utxo',txid,vout]);assert.equal(txid,oldTx);assert.equal(vout,0);const u=await rpc('gettxout',txid,vout,true); assert(u); const live={amount:BigInt(Math.round(u.value*1e8)),script:u.scriptPubKey.hex}; assert.deepEqual(live,out);return live;}}}:{})
})});
stub('@/lib/server/secret',{WrongPasswordError});
stub('@/lib/tx',{PlanError});
stub('@/lib/chains',{...chainsMod.namespace});
stub('@/lib/p2mr',{shrincsCounterOf:()=>{throw Error('counter');}});
stub('@/lib/server/db',{db:{authEvent:db.authEvent,label:{findMany:async q=>{log.push(['labels',q.where.walletId,q.where.chain]);return db.label.findMany(q)}},tx:db.tx}});
stub('@/lib/server/enforcer',{sidechains:()=>{throw Error('sidechain query');}});
stub('@/lib/server/sign-core',{SignError,
 signWith:async(chain,packet,ctx)=>{log.push(['stock',chain,ctx.p2mr.mode]);return stockSignWith(chain,packet,ctx);},
 signWaystoneLabWith:async(chain,packet,ctx,chosen,verified)=>{
  assert.equal(chosen.owner,'lab');assert.equal(chosen.family,'shrincs');assert.equal(verified,true);assert.equal(chain,'shrincs');
  if(ctx.frozen.has(chosen.txid+':'+chosen.vout))throw new SignError('Coin is frozen');
  const live=await ctx.prevOut(chosen.txid,chosen.vout);
  let parsed;
  try {parsed=psbt(packet)} catch {throw new SignError('Invalid test PSBT v2')}
  if(parsed.txid!==chosen.txid||parsed.vout!==chosen.vout||parsed.amount!==live.amount||parsed.script!==live.script||parsed.amount!==BigInt(chosen.amount)||parsed.script!==chosen.script||
     parsed.sequence!==chosen.sequence||parsed.destination!==chosen.destination||parsed.output!==BigInt(chosen.sendAmount)||parsed.proof.length)
    throw new SignError('Unapproved funded shape')
  log.push(['parsed',parsed.txid,parsed.vout]);
  const root=await chosen.secret();
  log.push(['unseal']);
  const signed=nativeAdapter.namespace.run({P:chosen.P,S:chosen.S,profile:chosen.profile,root,policy:chosen,
    coin:{txid:chosen.txid,vout:chosen.vout,script:live.script,sats:Number(live.amount)},after:Buffer.from(packet).toString('hex')});
  signed.tx=signed.raw;
  assert.equal(Buffer.from(signed.final,'hex').length,6053);
  assert.equal(signed.vsize,1562);
  assert.equal(hash(Buffer.from(signed.tx,'hex')).toString('hex'),
    get('fixtures/expected-tx.sha256').toString().trim());
  const digest=hash(Buffer.from(signed.final,'hex')).toString('hex');
  assert.equal(digest,'a83f6888688cdbc2890bbd248ada8a1b7e57e172558e2ec28bcfe8e75fa180a8');
  log.push(['lab']);return {route:'lab',hex:signed.tx,txid:signed.txid,vsize:1562,finalPsbtSha256:digest};
 }
});
await modules.get('route').link(id=>{assert(modules.has(id),'missing '+id);return modules.get(id)});
await modules.get('route').evaluate();

const post=modules.get('route').namespace.POST;
const server=createServer(async (req,res)=>{
 try{
  if(req.method!=='POST'||req.url!=='/api/sign'){res.writeHead(404);res.end();return;}
  if(req.headers.host!=='127.0.0.1:'+server.address().port){res.writeHead(403);res.end();return;}
  const payload=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>1048576){res.writeHead(413);res.end();return;}payload.push(chunk);}
  const result=await post(new Request('http://'+req.headers.host+req.url,{
    method:req.method,headers:req.headers,body:Buffer.concat(payload)
  }));
  res.writeHead(result.status,Object.fromEntries(result.headers.entries()));
  res.end(Buffer.from(await result.arrayBuffer()));
 }catch(e){res.writeHead(500);res.end('fixture server rejected request');}
});
const bind=Number(process.env.GORILLA_LOCAL_API_PORT||0);
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(bind,'127.0.0.1',resolve);});
const port=server.address().port, url='http://127.0.0.1:'+port+'/api/sign';
const body={walletId:'lab',chain:'shrincs',p2mr:'stateless',password:'synthetic',psbt:after.toString('base64'),
 profile:'not approved',waystoneLab:{walletId:'other'}};
const tokenFor=(data,opts={})=>{
 const event=nostr.finalizeEvent({kind:27235,created_at:opts.when??Math.round(Date.now()/1000),content:'',
  tags:[['u',opts.url??url],['method',opts.method??'POST'],['payload',createHash('sha256').update(JSON.stringify(data)).digest('hex')],['t',opts.label??'main']]},
  opts.key??fixtureKey);
 return {header:'Nostr '+Buffer.from(JSON.stringify(event)).toString('base64'),id:event.id};
};
const call=async(data,tok,headers={})=>{
 log.length=0;
 const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(tok?{Authorization:tok.header}:{}),...headers},body:JSON.stringify(data)});
 return {status:r.status,result:await r.json(),calls:log.map(x=>[...x])};
};
try {
 if(process.env.GORILLA_AUTH_PHASE==='consume') {
  const payload={...body,walletId:123}; // Refused by route schema, but real auth event is consumed in DB first.
  const token=tokenFor(payload,{label:'consume-once-before-restart'});
  const r=await call(payload,token);
  assert.equal(r.status,400);assert.deepEqual(r.calls,[]);
  assert(await db.authEvent.findUnique({where:{id:token.id}}));
  console.log(JSON.stringify({phase:'consume',port,pid:process.pid,eventId:token.id,header:token.header,payload}));
 } else {
  const prior=JSON.parse(Buffer.from(process.env.GORILLA_AUTH_PRIOR,'base64').toString('utf8'));
  assert.notEqual(process.pid,prior.pid);
  assert(await db.authEvent.findUnique({where:{id:prior.eventId}}));
  assert(Math.round(Date.now()/1000)-JSON.parse(Buffer.from(prior.header.slice(6),'base64')).created_at<60);
  assert.deepEqual(await call(prior.payload,{header:prior.header}),{status:401,result:{error:'Unauthorized'},calls:[]});
  assert.equal((await call(body,null)).status,401);
  assert.equal((await call(body,tokenFor(body,{key:unknownKey,label:'unknown-key'}))).status,403);
  assert.equal((await call(body,tokenFor(body,{url:url+'?wrong=1',label:'wrong-url'}))).status,401);
  assert.equal((await call(body,tokenFor(body,{method:'GET',label:'wrong-method'}))).status,401);
  assert.equal((await call(body,tokenFor(body,{when:Math.round(Date.now()/1000)-120,label:'expired'}))).status,401);
  assert.equal((await call({...body,p2mr:'ecc'},tokenFor(body,{label:'mutated-payload'}))).status,401);
  assert.equal((await call(body,tokenFor(body,{label:'cross-site'}),{Origin:'null'})).status,403);
  const fresh=tokenFor(body,{label:'fresh-valid-after-reopen'}), signed=await call(body,fresh);
  assert.equal(signed.status,200,JSON.stringify(signed));
  assert.equal(signed.result.txid,'5d1eb99d07ab4c32e176232dc821c72b3d7e9385c229c6c9bb519c7fe854c204');
  assert(await db.authEvent.findUnique({where:{id:fresh.id}}));
  const [check]=await rpc('testmempoolaccept',[signed.result.hex]);
  assert(check.allowed&&check.txid===signed.result.txid&&check.vsize===1562);
  assert.deepEqual(await currentState(),beforeLive);
  console.log(JSON.stringify({phase:'reopened',previousPid:prior.pid,pid:process.pid,
    authBlob:authSource.sha,configBlob:authConfigSource.sha,port,replayCrossProcess:true,wrongAuthRefusals:8,
    positive:signed.calls,txid:signed.result.txid,finalPsbtSha256:signed.result.finalPsbtSha256,
    vsize:check.vsize,allowed:check.allowed,unchangedAfter:true}));
 }
} finally {
 await new Promise(resolve=>server.close(resolve));
 await db.$disconnect();
}
