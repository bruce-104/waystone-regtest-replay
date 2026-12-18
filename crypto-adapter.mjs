
import { createHash, createHmac } from "node:crypto"
import assert from "node:assert/strict"
import { Transaction } from "@scure/btc-signer"
import { RawPSBTV2 } from "@scure/btc-signer/psbt.js"
import { p2mrSighash, shrincsCounterOf } from "@/lib/p2mr"
import { taggedHash } from "@/lib/unified-sighash"
import * as shrincs from "@/lib/shrincs"

const bytes = h => Buffer.from(h,"hex")
const hex = b => Buffer.from(b).toString("hex")
const cat = (...x) => Buffer.concat(x)
const u = (...x) => Buffer.from(x)
const hash = b => createHash("sha256").update(b).digest("hex")

function recoverySeed(payload, rootDigest) {
  assert.equal(payload.length,74)
  assert.equal(hash(payload),rootDigest)
  const mac = (key,msg) => createHmac("sha512",key).update(msg).digest()
  let key=payload.subarray(42), chain=payload.subarray(9,41)
  for (const index of [360,1,0,0,0]) {
    const be=Buffer.alloc(4); be.writeUInt32BE(0x80000000+index)
    const r=mac(chain,cat(u(0),key,be))
    key=r.subarray(0,32);chain=r.subarray(32)
  }
  return mac("Bitcoin SHRINCS keygen",key).subarray(0,48)
}

// One already-approved synthetic fixture only, not a general or interoperable wallet signer.
export function run(data) {
  const {policy, coin}=data
  assert.equal(policy.profile,"lab-1/P-U31")
  const raw=bytes(data.after), parsed=RawPSBTV2.decode(raw)
  assert.equal(parsed.global.version,2)
  assert.equal(hex(RawPSBTV2.encode(parsed)),hex(raw))
  const opts={allowUnknownInputs:true,allowUnknownOutputs:true}
  const tx=Transaction.fromPSBT(raw,opts)
  assert.equal(tx.inputsLength,1);assert.equal(tx.outputsLength,1)
  assert.equal(tx.version,2);assert.equal(tx.lockTime,0)
  const i=tx.getInput(0),o=tx.getOutput(0)
  assert.equal(hex(i.txid),policy.txid);assert.equal(i.index,policy.vout);assert.equal(i.sequence,policy.sequence)
  assert.equal(hex(i.witnessUtxo.script),policy.script);assert.equal(i.witnessUtxo.amount,BigInt(policy.amount))
  assert.equal(hex(o.script),policy.destination);assert.equal(o.amount,BigInt(policy.sendAmount));assert.equal(tx.fee,BigInt(policy.fee))
  assert.deepEqual(coin,{txid:policy.txid,vout:policy.vout,script:policy.script,sats:policy.amount})
  const primary=cat(u(0x43,2),bytes(policy.P),u(0xac))
  const recovery=cat(u(0x31,1),bytes(policy.S),u(0xac))
  const leaf=sc=>taggedHash("TapLeaf",cat(u(0xc2,sc.length),sc))
  const hP=leaf(primary),hS=leaf(recovery),control=cat(u(0xc3),hP)
  const root=taggedHash("TapBranch",cat(...[hP,hS].sort(Buffer.compare)))
  assert.equal(hex(cat(u(0x52,32),root)),policy.script)
  const role={version:0xc2,script:recovery,keyVersion:1,hashType:0,ctx:Buffer.from("Waystone","ascii")}
  const digest=p2mrSighash({version:tx.version,lockTime:tx.lockTime,inputs:[i],outputs:[o]},0,
    [{script:bytes(coin.script),amount:BigInt(coin.sats)}],role)
  const keys=shrincs.keygen(recoverySeed(bytes(data.root),policy.rootDigest),[0,31])
  assert.equal(hex(keys.publicKey),policy.S)
  assert.equal(hex(shrincs.publicKeyOf(keys.secretKey)),policy.S)
  const sig=shrincs.sign(digest,role.ctx,keys.secretKey,null)
  assert.equal(sig.length,5777);assert.equal(shrincsCounterOf(sig),null);assert.equal(sig[0],255)
  assert(shrincs.verify(digest,sig,role.ctx,bytes(policy.S)))
  parsed.inputs[0].finalScriptWitness=[cat(sig,u(role.hashType)),recovery,control]
  const final=RawPSBTV2.encode(parsed), finished=Transaction.fromPSBT(final,opts)
  assert(finished.isFinal)
  return { final:hex(final), raw:hex(finished.extract()), txid:finished.id, vsize:finished.vsize }
}
