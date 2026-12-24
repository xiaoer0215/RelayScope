import {createHmac,randomInt} from "node:crypto"
import {createTransport} from "nodemailer"
import {z} from "zod"
import {defaultLanguage,isLanguage} from "../src/public-paths.ts"
import {verificationEmail} from "./verification-email.ts"
import type {MailPurpose} from "../src/sign-in-policy.ts"
import {digest,matchText} from "./auth.ts"
import {authKey,authSettings,type AuthSettings} from "./auth-settings.ts"
import type {Database,Executor} from "./database.ts"
import {publicHost} from "./network.ts"
import {configuration} from "./repository.ts"
import {AppError} from "./validation.ts"

export const addressInput=z.string().trim().normalize("NFKC").toLowerCase().max(254).pipe(z.email())
export const emailProof=z.object({email:addressInput,code:z.string().regex(/^\d{6}$/)}).strict()
export const requestInput=z.object({email:addressInput,purpose:z.enum(["register","login","reset","bind"]),
  language:z.string().max(10).refine(isLanguage).default(defaultLanguage),policiesAccepted:z.boolean().optional()}).strict()
const lifetime=10*60*1000
const expired=()=>new AppError(400,"验证码无效或已过期，请重新获取。")
type Challenge={session_hash:string,member_id:string|null,member_epoch:number|null,code_hash:string,expires_at:number,attempts:number,created_at:number}
type ChallengeRequest=z.infer<typeof requestInput>&{sessionId:string,memberId?:string,epoch?:number}
type Message={from:string,to:string,subject:string,text:string}
export type MailDelivery=(smtp:AuthSettings["mail"],message:Message)=>Promise<void>

export const sendCodeMail:MailDelivery=async(smtp,message)=>{
  const {host,servername}=await publicHost(smtp.host,AbortSignal.timeout(5000))
  const transport=createTransport({
    host,port:smtp.port,secure:smtp.secure,requireTLS:true,auth:{user:smtp.user,pass:smtp.password},
    tls:{servername,rejectUnauthorized:true,minVersion:"TLSv1.2"},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000,
    disableFileAccess:true,disableUrlAccess:true,logger:false,debug:false
  })
  try{
    const result=await transport.sendMail(message)
    if(!result.accepted.length)throw Error("SMTP delivery rejected")
  }finally{transport.close()}
}
function challengeDigest(env:NodeJS.ProcessEnv,...fields:(string|number)[]){
  const key=authKey(env,"email")
  try{return createHmac("sha256",key).update(JSON.stringify(fields)).digest("hex")}
  finally{key.fill(0)}
}
export async function issueEmailChallenge(db:Database,env:NodeJS.ProcessEnv,input:ChallengeRequest,deliver:MailDelivery=sendCodeMail){
  const {email,purpose}=input
  const {mail,revision,emailRegistration}=await authSettings(db,env)
  if(!mail.enabled)throw new AppError(503,"邮箱服务尚未开启，请联系管理员。")
  if(purpose==="register"&&!emailRegistration)throw new AppError(409,"设置已更新，请刷新后重试。")
  const now=Date.now(),session=digest(input.sessionId),address=challengeDigest(env,"address",email)
  const code=String(randomInt(0,1000000)).padStart(6,"0")
  const proof=challengeDigest(env,"proof",email,purpose,session,now,code)
  const allowed=await db.transaction(async tx=>{
    const lock=tx.driver==="mysql"?" FOR UPDATE":""
    const [current]=await tx.rows("SELECT revision FROM auth_settings WHERE slot=1"+lock)
    if(Number(current?.revision)!==revision)throw new AppError(409,"设置已更新，请刷新后重试。")
    const [previous]=await tx.rows<{created_at:number}>("SELECT created_at FROM email_challenges WHERE address_hash=? AND purpose=?"+lock,[address,purpose])
    if(previous&&now-Number(previous.created_at)<60000)throw new AppError(429,"请在 60 秒后重新获取验证码。")
    const [owner]=await tx.rows<{member_id:string,epoch:number,enabled:number}>("SELECT m.member_id,m.epoch,m.enabled FROM member_emails e JOIN members m ON m.member_id=e.member_id WHERE e.email=?",[email])
    const forMember=purpose==="login"||purpose==="reset"
    const eligible=forMember?!!owner?.enabled:!owner
    const member=purpose==="bind"?input.memberId:forMember?owner?.member_id:undefined
    const epoch=purpose==="bind"?input.epoch:forMember?owner?.epoch:undefined
    if(previous)await tx.run("DELETE FROM email_challenges WHERE address_hash=? AND purpose=?",[address,purpose])
    // A pending or undeliverable code cannot authenticate a request. Unknown addresses have the same cooldown.
    await tx.run("INSERT INTO email_challenges(address_hash,purpose,session_hash,code_hash,member_id,member_epoch,attempts,created_at,expires_at) VALUES(?,?,?,?,?,?,-1,?,?)",
      [address,purpose,session,proof,member??null,epoch??null,now,now+lifetime])
    return eligible
  })
  if(allowed){
    const {settings}=await configuration(db)
    const site=settings.branding.name.replace(/[\r\n]/g," ")
    const language=isLanguage(input.language)?input.language:defaultLanguage
    try{
      await deliver(mail,{from:mail.from,to:email,...verificationEmail(site,purpose,code,language)})
    }catch{throw new AppError(503,"验证码发送失败，请稍后重试。")}
    const activated=await db.run("UPDATE email_challenges SET attempts=0 WHERE address_hash=? AND purpose=? AND code_hash=? AND attempts=-1",[address,purpose,proof])
    if(!activated)throw new AppError(409,"设置已更新，请刷新后重试。")
  }
  return {ok:true}
}

export async function withEmailCode<T>(db:Database,env:NodeJS.ProcessEnv,input:z.infer<typeof emailProof>,purpose:MailPurpose,sessionId:string,
  complete:(tx:Executor,memberId:string|null,epoch:number|null)=>Promise<T>):Promise<T>{
  const {email,code}=input
  const address=challengeDigest(env,"address",email),session=digest(sessionId)
  const result=await db.transaction(async tx=>{
    const [row]=await tx.rows<Challenge>("SELECT session_hash,member_id,member_epoch,code_hash,expires_at,attempts,created_at FROM email_challenges WHERE address_hash=? AND purpose=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[address,purpose])
    if(!row||row.expires_at<=Date.now()||row.attempts<0||row.attempts>=5||!matchText(row.session_hash,session))return
    const expected=challengeDigest(env,"proof",email,purpose,session,Number(row.created_at),code)
    if(!matchText(row.code_hash,expected)){
      // Return instead of throwing so the failed attempt commits even when the response is an error.
      await tx.run("UPDATE email_challenges SET attempts=attempts+1 WHERE address_hash=? AND purpose=?",[address,purpose])
      return
    }
    await tx.run("DELETE FROM email_challenges WHERE address_hash=? AND purpose=?",[address,purpose])
    return {value:await complete(tx,row.member_id,row.member_epoch)}
  })
  if(!result)throw expired()
  return result.value
}
