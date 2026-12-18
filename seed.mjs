
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {db,seal,checked,sha} from "./account.mjs";
const fixture=process.env.GORILLA_REPLAY_ROOT+'/fixtures/';
const vec=JSON.parse(readFileSync(fixture+"commitments.json")).minimal_vector.profiles["P-U31"];
const packet=JSON.parse(readFileSync(fixture+"transport-Sjors.json"));
const root=readFileSync(fixture+"public-test-root.hex","utf8").trim();
const p={version:1,profile:"lab-1/P-U31",network:"regtest",owner:"lab",family:"shrincs",
 txid:packet.input.split(":")[0],vout:0,amount:packet.input_sat,script:vec.spk,P:vec.P,S:vec.S,
 destination:packet.output_spk,sendAmount:packet.output_sat,fee:packet.fee_sat,sequence:0xfffffffd,
 rootDigest:sha(Buffer.from(root,"hex"))};
const payload=JSON.stringify(p);
checked(payload,"lab","shrincs");
const encSeed=await seal(JSON.stringify({root,policyDigest:sha(payload),owner:"lab",domain:"synthetic-waystone-only-v1"}),"synthetic");
const stockPublic={family:"shrincs",fingerprint:0,path:"m/360'/1'/0'",xpub:"not-a-live-xpub",
 p2mr:JSON.stringify({scheme:"delving",shrincs:p.S})};
try {
 await db.$transaction([
  db.wallet.create({data:{id:"lab",name:"Synthetic Waystone",kind:"seed",encSeed}}),
  db.wallet.create({data:{id:"stock",name:"Stock control",kind:"seed"}}),
  db.wallet.create({data:{id:"watch",name:"Watch control",kind:"watch"}}),
  db.walletAccount.create({data:{...stockPublic,walletId:"lab",waystoneLabV1:payload}}),
  db.walletAccount.create({data:{...stockPublic,walletId:"stock"}}),
  db.walletAccount.create({data:{...stockPublic,walletId:"watch"}})
 ]);
 assert.equal(await db.walletAccount.count(),3);
 console.log(JSON.stringify({phase:"write",pid:process.pid,models:["Wallet","WalletAccount"],labPolicySha256:sha(payload),ordinaryNull:true}));
} finally {await db.$disconnect();}
