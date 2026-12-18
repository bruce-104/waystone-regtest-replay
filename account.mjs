
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {join} from "node:path";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
const stage=process.env.GORILLA_PRISMA_STAGE;
assert(stage?.startsWith("/tmp/"));
assert(process.env.DATABASE_URL?.startsWith("file:/tmp/"));
registerHooks({resolve(q,c,next){
 if(q==="server-only")return next("data:text/javascript,export {}",c);
 if(q==="@/lib/generated/prisma/client")return next(pathToFileURL(join(stage,"lib/generated/prisma/client.ts")).href,c);
 return next(q,c);
}});
const {db}=await import(pathToFileURL(join(stage,"lib/server/db.ts")).href);
const {seal,unseal,WrongPasswordError}=await import(pathToFileURL(join(stage,"lib/server/secret.ts")).href);
const sha=s=>createHash("sha256").update(s).digest("hex");
const family="shrincs";
const keys=["version","profile","network","owner","family","txid","vout","amount","script",
 "P","S","destination","sendAmount","fee","sequence","rootDigest"];
const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hex=(s,n)=>typeof s==="string"&&new RegExp("^[0-9a-f]{"+n+"}$").test(s);
export class WalletError extends Error {}
export { db, seal, unseal, WrongPasswordError, sha };
export function checked(raw,owner,f) {
 const p=JSON.parse(raw);
 if (!p || !exact(Object.keys(p),keys) || raw!==JSON.stringify(p) ||
   p.version!==1 || p.profile!=="lab-1/P-U31" || p.network!=="regtest" || p.owner!==owner || p.family!==f || f!==family ||
   !hex(p.txid,64)||p.vout!==0 || !hex(p.script,68)||!hex(p.P,132)||!hex(p.S,96)||
   !hex(p.destination,68)||!hex(p.rootDigest,64)||
   ![p.amount,p.sendAmount,p.fee].every(x=>Number.isSafeInteger(x)&&x>0) ||
   p.amount-p.sendAmount!==p.fee || p.fee>1000 || p.sequence!==0xfffffffd)
  throw new WalletError("Invalid wallet-owned lab policy");
 return p;
}
export async function readProfile(owner, family) {
 const row=await db.walletAccount.findUnique({where:{walletId_family:{walletId:owner,family}}});
 if(!row)throw new WalletError("Wallet account does not exist");
 if(row.waystoneLabV1===null)return null;
 return checked(row.waystoneLabV1,owner,family);
}
export async function walletAccount(owner, family, password){
 const [w,row]=await Promise.all([db.wallet.findUnique({where:{id:owner}}),
   db.walletAccount.findUnique({where:{walletId_family:{walletId:owner,family}}})]);
 if(!w||!row||w.kind==="watch")throw new WalletError("Wallet account cannot sign");
 const stock={fingerprint:row.fingerprint,accountPath:row.path,
   keyFor:()=>{throw new WalletError("No native stock key provider in this fixture")},
   p2mr:{keys:JSON.parse(row.p2mr), xpub:row.xpub, chainCode:new Uint8Array(),
     shrincsSecret:()=>{throw new WalletError("Stock fixture signer may not derive a secret")},
     p521Secret:()=>{throw new WalletError("Stock fixture signer may not derive a secret")}}};
 if(row.waystoneLabV1===null)return stock;
 const approvedPayment=checked(row.waystoneLabV1,owner,family);
 // Authentication uses Gorilla's exact encrypted envelope. Unwrap only after the dispatch validates the live input.
 return {...stock,waystoneLab:{walletId:owner,family,version:approvedPayment.version,profile:approvedPayment.profile,
   approvedPayment:{...approvedPayment,secret:async()=>{
     const unlocked=JSON.parse(await unseal(w.encSeed, typeof password==="string"?password:""));
     if(unlocked.owner!==owner || unlocked.domain!=="synthetic-waystone-only-v1" ||
        unlocked.policyDigest!==sha(row.waystoneLabV1) || !hex(unlocked.root,148) ||
        sha(Buffer.from(unlocked.root,"hex"))!==approvedPayment.rootDigest)
       throw new WalletError("Lab wallet envelope does not authenticate the restored policy");
     return unlocked.root;
   }}}};
}
