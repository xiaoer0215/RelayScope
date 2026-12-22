import {randomUUID} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import type {SupportTicket,TicketPage} from "../src/support-types.ts"
import {operator,rate} from "./auth.ts"
import type {Database,Executor} from "./database.ts"
import {requireMember} from "./members.ts"
import {recordChange} from "./repository.ts"
import {safeContent,visibleText} from "./text.ts"
import {AppError} from "./validation.ts"

const page=z.coerce.number().int().min(1).max(10000000).default(1)
const accountQuery=z.object({page}).strict()
const status=z.enum(["pending","answered","all"])
const ticketQuery=accountQuery.extend({ticket:z.uuid().optional(),status:status.default("all")})
const opsQuery=accountQuery.extend({status:status.default("pending")})
const ticket=z.object({title:visibleText(80).refine(value=>!/[\r\n]/.test(value)),body:visibleText(2000),expectedMember:z.uuid()}).strict()
const reply=z.object({id:z.uuid(),body:visibleText(2000)}).strict()

async function listTickets(tx:Executor,requested:number,scope:{member?:string,status:z.infer<typeof status>}):Promise<TicketPage>{
  const personal=scope.member!==undefined
  const where=(personal?" WHERE t.member_id=?":" WHERE 1=1")+(scope.status==="pending"?" AND t.reply_id IS NULL":scope.status==="answered"?" AND t.reply_id IS NOT NULL":"")
  const args=scope.member?[scope.member]:[]
  const total=Number((await tx.rows("SELECT COUNT(*) AS n FROM support_tickets t"+where,args))[0].n)
  const pages=Math.max(1,Math.ceil(total/10))
  const current=Math.min(requested,pages)
  const order=!personal&&scope.status==="pending"?"ASC":"DESC"
  const rows=await tx.rows<SupportTicket>(
    "SELECT t.ticket_id AS id,t.title,t.body,t.created_at AS createdAt,p.body AS reply,p.created_at AS repliedAt"+
    (personal?",CASE WHEN t.reply_id IS NOT NULL AND r.message_id IS NULL THEN 1 ELSE 0 END AS unread":",c.public_id AS member")+" FROM support_tickets t "+
    (personal?"LEFT JOIN message_reads r ON r.message_id=t.reply_id AND r.member_id=t.member_id ":"JOIN member_cards c ON c.member_id=t.member_id ")+
    "LEFT JOIN platform_messages p ON p.message_id=t.reply_id AND p.member_id=t.member_id"+where+
    " ORDER BY "+(personal?"COALESCE(p.created_at,t.created_at)":"t.created_at")+" "+order+",t.ticket_id LIMIT 10 OFFSET "+(current-1)*10,args)
  return {rows,page:current,pages,total}
}

export function registerSupport(app:FastifyInstance,db:Database){
  app.get("/api/v1/account/support",async req=>db.transaction(async tx=>{
    const user=await requireMember(tx,req)
    const query=ticketQuery.parse(req.query)
    if(query.ticket){
      // Resolve the current page by the same ordering as the list, also for old tickets.
      const [target]=await tx.rows<{updated:number}>("SELECT COALESCE(p.created_at,t.created_at) AS updated FROM support_tickets t LEFT JOIN platform_messages p ON p.message_id=t.reply_id AND p.member_id=t.member_id WHERE t.member_id=? AND t.ticket_id=?",[user.member_id,query.ticket])
      if(!target)throw new AppError(404,"找不到该工单。")
      const [row]=await tx.rows<{position:number}>("SELECT COUNT(*) AS position FROM support_tickets t LEFT JOIN platform_messages p ON p.message_id=t.reply_id AND p.member_id=t.member_id WHERE t.member_id=? AND (COALESCE(p.created_at,t.created_at)>? OR (COALESCE(p.created_at,t.created_at)=? AND t.ticket_id<?))",[user.member_id,target.updated,target.updated,query.ticket])
      query.page=Math.floor(Number(row.position)/10)+1
      query.status="all"
    }
    return listTickets(tx,query.page,{member:user.member_id,status:query.status})
  }))
  app.post("/api/v1/account/support/read",{onRequest:app.csrfProtection,config:rate(60)},async req=>{
    const {id,expectedMember}=z.object({id:z.uuid(),expectedMember:z.uuid()}).strict().parse(req.body)
    return db.transaction(async tx=>{
      const user=await requireMember(tx,req)
      if(user.member_id!==expectedMember)throw new AppError(409,"登录账号已切换，请刷新后重试。")
      const [row]=await tx.rows<{reply_id:string}>("SELECT reply_id FROM support_tickets WHERE member_id=? AND ticket_id=? AND reply_id IS NOT NULL",[user.member_id,id])
      if(!row)throw new AppError(404,"找不到该工单。")
      await tx.run("INSERT INTO message_reads(member_id,message_id,read_at) VALUES(?,?,?)"+
        (tx.driver==="mysql"?" ON DUPLICATE KEY UPDATE read_at=message_reads.read_at":" ON CONFLICT(member_id,message_id) DO NOTHING"),
        [user.member_id,row.reply_id,Date.now()])
      return {ok:true}
    })
  })
  app.post("/api/v1/account/support",{onRequest:app.csrfProtection,config:rate(8,300000)},async req=>{
    const {title,body,expectedMember}=ticket.parse(req.body)
    safeContent(title)
    safeContent(body)
    return db.transaction(async tx=>{
      const user=await requireMember(tx,req)
      if(user.member_id!==expectedMember)throw new AppError(409,"登录账号已切换，请刷新后重试。")
      const id=randomUUID()
      await tx.run("INSERT INTO support_tickets(ticket_id,member_id,title,body,created_at) VALUES(?,?,?,?,?)",[id,user.member_id,title,body,Date.now()])
      return {id}
    })
  })
  app.get("/api/v1/ops/support",async req=>{
    operator(req)
    const {page,status}=opsQuery.parse(req.query)
    return db.transaction(tx=>listTickets(tx,page,{status}))
  })
  app.post("/api/v1/ops/support/reply",{onRequest:app.csrfProtection,config:rate(30)},async req=>{
    const actor=operator(req)
    const {id,body}=reply.parse(req.body)
    safeContent(body)
    return db.transaction(async tx=>{
      const [item]=await tx.rows<{member_id:string,reply_id:string|null}>(
        "SELECT member_id,reply_id FROM support_tickets WHERE ticket_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[id])
      if(!item)throw new AppError(404,"找不到该工单。")
      if(item.reply_id)throw new AppError(409,"该工单已有回复，请刷新查看。")
      if(req.session.operatorMember===item.member_id||req.session.memberId===item.member_id)throw new AppError(403,"不能回复自己的工单。")
      const message=randomUUID()
      // The existing reply_id foreign key stores the private reply. Leave it
      // unpublished so even legacy inbox consumers cannot return its content.
      await tx.run("INSERT INTO platform_messages(message_id,member_id,kind,title,body,created_at,published_at) VALUES(?,?,'ticket','',?,?,NULL)",
        [message,item.member_id,body,Date.now()])
      const changed=await tx.run("UPDATE support_tickets SET reply_id=? WHERE ticket_id=? AND reply_id IS NULL",[message,id])
      if(!changed)throw new AppError(409,"该工单已有回复，请刷新查看。")
      await recordChange(tx,actor,"回复工单",id,"工单已回复")
      return {ok:true}
    })
  })
}
