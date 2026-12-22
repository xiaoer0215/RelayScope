import {randomUUID,createHmac} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import {matchText,rate} from "./auth.ts"
import {AppError} from "./validation.ts"
import {secret,type Database,type Executor} from "./database.ts"
import {dateOf,recordChange} from "./repository.ts"
import {requireMember} from "./members.ts"

export function paymentReady(env:NodeJS.ProcessEnv){
  const key=secret(env,"PAYMENT_SECRET")
  if(key.length<32||key===secret(env,"SESSION_SECRET")||!env.PAYMENT_URL||!env.PUBLIC_ORIGIN?.startsWith("https://"))return false
  try{
    const url=new URL(env.PAYMENT_URL)
    return url.protocol==="https:"&&!url.search&&!url.hash&&!url.username&&!url.password
  }catch{return false}
}
export async function ledger(tx:Executor,member:string,entry:string,points:number,credit:number,id=randomUUID() as string){
  if(!Number.isSafeInteger(points)||!Number.isSafeInteger(credit)||!points&&!credit)throw new AppError(400,"无效的账务变动")
  const changed=await tx.run("UPDATE members SET points=points+?,credit=credit+? WHERE member_id=? AND enabled=1 AND points>=? AND credit>=? AND points<=? AND credit<=?",
    [points,credit,member,Math.max(0,-points),Math.max(0,-credit),1000000000-Math.max(points,0),1000000000-Math.max(credit,0)])
  if(!changed)throw new AppError(409,"积分或余额不足，或账号已停用")
  await tx.run("INSERT INTO member_ledger(entry_id,member_id,event_name,points,credit,created_at) VALUES(?,?,?,?,?,?)",[id,member,entry,points,credit,Date.now()])
}
const cents=z.number().int().min(100).max(100000)
const notification=z.object({order:z.uuid(),cents,reference:z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),status:z.literal("paid"),timestamp:z.number().int().positive()}).strict()
const sign=(env:NodeJS.ProcessEnv,parts:(string|number)[])=>createHmac("sha256",secret(env,"PAYMENT_SECRET")).update(parts.join("\n")).digest("hex")

async function settle(tx:Executor,id:string,amount:number,reference:string){
  // Concurrent callbacks for the same order must see the committed reference and return the same receipt.
  const [order]=await tx.rows("SELECT * FROM payment_orders WHERE order_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[id])
  if(!order)throw new AppError(404,"订单不存在")
  if(order.cents!==amount||order.channel!=="payment")throw new AppError(400,"订单信息不匹配")
  if(order.stage==="paid"&&order.provider_ref===reference)return {paid:true}
  const changed=await tx.run("UPDATE payment_orders SET stage='paid',provider_ref=?,paid_at=? WHERE order_id=? AND stage='pending'",[reference,Date.now(),id])
  if(!changed)throw new AppError(409,"订单已处理")
  await ledger(tx,String(order.member_id),"在线充值",0,amount,"pay-"+id)
  await recordChange(tx,"支付回调","充值到账",id,amount+" 分")
  return {paid:true}
}
export function registerWallet(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const guard={onRequest:app.csrfProtection,config:rate(10)}
  app.post("/api/v1/account/checkin",guard,async req=>db.transaction(async tx=>{
    const {member_id:id}=await requireMember(tx,req)
    const day=dateOf(Date.now())
    await tx.run("INSERT INTO points_checkin(member_id,day_label) VALUES(?,?)",[id,day])
    await ledger(tx,id,"每日签到",10,0)
    return {earned:10,day}
  }))
  app.post("/api/v1/account/convert",guard,async req=>{
    const {units}=z.object({units:z.number().int().min(1).max(1000)}).strict().parse(req.body)
    return db.transaction(async tx=>{
      const {member_id:id}=await requireMember(tx,req)
      await ledger(tx,id,"余额兑换积分",units*100,-units*100)
      return {points:units*100}
    })
  })
  app.post("/api/v1/account/orders",guard,async req=>{
    const {member_id}=await requireMember(db,req)
    const {cents:amount}=z.object({cents}).strict().parse(req.body)
    if(!paymentReady(env))throw new AppError(503,"在线支付暂未开通")
    const id=randomUUID(),created=Date.now()
    await db.run("INSERT INTO payment_orders(order_id,member_id,cents,channel,stage,created_at) VALUES(?,?,?,'payment','pending',?)",[id,member_id,amount,created])
    const url=new URL(env.PAYMENT_URL!)
    const notify=env.PUBLIC_ORIGIN+"/api/v1/payments/notify"
    const back=env.PUBLIC_ORIGIN+"/#/account/wallet"
    url.search=new URLSearchParams({order:id,cents:String(amount),timestamp:String(created),notify,back,
      signature:sign(env,["checkout",id,amount,created,notify,back])}).toString()
    return {id,checkout:url.toString()}
  })
  app.post("/api/v1/payments/notify",{config:rate(120),bodyLimit:2048},async req=>{
    if(!paymentReady(env))throw new AppError(503,"支付接口未启用")
    const data=notification.parse(req.body)
    const expected=sign(env,["notify",data.order,data.cents,data.reference,data.status,data.timestamp])
    if(Math.abs(Date.now()-data.timestamp)>300000||!matchText(expected,String(req.headers["x-payment-signature"]??"")))throw new AppError(401,"支付通知无法确认")
    return db.transaction(async tx=>settle(tx,data.order,data.cents,data.reference))
  })
}
