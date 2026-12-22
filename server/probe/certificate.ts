import {createHmac,randomBytes,timingSafeEqual} from "node:crypto"
import {secret} from "../database.ts"
import type {Certificate,CheckResult} from "../../src/verification.ts"

// The seal binds the measurement, not the viewer's permissions or ranking.
export function certificateIssuer(env:NodeJS.ProcessEnv){
  const material=secret(env,"CERTIFICATE_SECRET")||secret(env,"SESSION_SECRET")||randomBytes(32)
  const key=createHmac("sha256",material).update("RelayScope/report-certificate/v1").digest()
  return (r:CheckResult,verify?:string):Certificate|undefined=>{
    if(!r.published||r.private||r.origin==="demo"||r.score===null||r.expiresAt!==undefined&&r.expiresAt<=Date.now())return
    const day=new Date(r.testedAt+8*3600000).toISOString().slice(0,10).replaceAll("-","")
    const number="RS-"+day+"-"+r.id.replace(/[^a-z0-9]/gi,"").slice(0,12).toUpperCase()
    const payload=JSON.stringify([number,r.id,r.service,r.group,r.model,r.line,r.origin,r.testedAt,r.expiresAt,r.score,r.ability,r.verdict,r.suite,r.details,r.evidence])
    const signature=createHmac("sha256",key).update(payload).digest("hex")
    const verified=verify===undefined?undefined:/^[0-9a-f]{64}$/.test(verify)&&timingSafeEqual(Buffer.from(signature),Buffer.from(verify))
    return {number,issuedAt:r.testedAt,signature,verified,origin:env.PUBLIC_ORIGIN||undefined}
  }
}
