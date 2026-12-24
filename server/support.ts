import {randomUUID} from "node:crypto"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import type {SupportTicket,TicketEntry,TicketPage,TicketStatus,TicketThread} from "../src/support-types.ts"
import {operator,rate} from "./auth.ts"
import type {Database,Executor} from "./database.ts"
import {requireMember} from "./members.ts"
import {recordChange} from "./repository.ts"
import {safeContent,visibleText} from "./text.ts"
import {AppError} from "./validation.ts"

const page=z.coerce.number().int().min(1).max(10000000).default(1)
const status=z.enum(["pending","answered","all"])
const ticketQuery=z.object({page,ticket:z.uuid().optional(),status:status.default("all")}).strict()
const opsQuery=z.object({page,status:status.default("pending")}).strict()
const detailQuery=z.object({before:z.coerce.number().int().positive().max(2147483647).optional()}).strict()
const ticket=z.object({title:visibleText(80).refine(value=>!/[\r\n]/.test(value)),body:visibleText(2000),expectedMember:z.uuid()}).strict()
const version=z.number().int().nonnegative().max(2147483646)
const reply=z.object({id:z.uuid(),body:visibleText(2000),revision:version}).strict()
const read=z.object({id:z.uuid(),expectedMember:z.uuid(),revision:version.optional()}).strict()
const followUp=reply.extend({expectedMember:z.uuid()})
// Old clients can still submit an initial staff reply, but cannot overwrite an active conversation.
const staffReply=reply.extend({revision:version.default(0)})

function ticketSelect(personal:boolean){
  return "SELECT t.ticket_id AS id,t.title,t.body,t.created_at AS createdAt,t.revision,t.updated_at AS updatedAt,p.body AS reply,p.created_at AS repliedAt,"+
    "COALESCE(p.body,e.member_body,t.body) AS latestBody,"+
    (personal?"CASE WHEN t.reply_id IS NOT NULL AND r.message_id IS NULL THEN 1 ELSE 0 END AS unread":"c.public_id AS member")+" FROM support_tickets t "+
    (personal?"LEFT JOIN message_reads r ON r.message_id=t.reply_id AND r.member_id=t.member_id ":"JOIN member_cards c ON c.member_id=t.member_id ")+
    "LEFT JOIN support_entries e ON e.ticket_id=t.ticket_id AND e.sequence_num=t.revision "+
    "LEFT JOIN platform_messages p ON p.message_id=t.reply_id AND p.member_id=t.member_id"
}

async function listTickets(tx:Executor,requested:number,scope:{member?:string,status:TicketStatus}):Promise<TicketPage>{
  const personal=scope.member!==undefined
  const where=(personal?" WHERE t.member_id=?":" WHERE 1=1")+(scope.status==="pending"?" AND t.reply_id IS NULL":scope.status==="answered"?" AND t.reply_id IS NOT NULL":"")
  const args=scope.member?[scope.member]:[]
  const total=Number((await tx.rows("SELECT COUNT(*) AS n FROM support_tickets t"+where,args))[0].n)
  const pages=Math.max(1,Math.ceil(total/10))
  const current=Math.min(requested,pages)
  const order=!personal&&scope.status==="pending"?"ASC":"DESC"
  const rows=await tx.rows<SupportTicket>(ticketSelect(personal)+where+
    " ORDER BY t.updated_at "+order+",t.ticket_id LIMIT 10 OFFSET "+(current-1)*10,args)
  return {rows,page:current,pages,total}
}

async function thread(tx:Executor,params:unknown,query:unknown,member?:string):Promise<TicketThread>{
  const {id}=z.object({id:z.uuid()}).parse(params)
  const {before}=detailQuery.parse(query)
  const [item]=await tx.rows<SupportTicket>(ticketSelect(!!member)+" WHERE t.ticket_id=?"+(member?" AND t.member_id=?":""),member?[id,member]:[id])
  if(!item)throw new AppError(404,"找不到该工单。")
  const entries=await tx.rows<TicketEntry>(
    "SELECT e.sequence_num AS seq,e.created_at AS createdAt,COALESCE(e.member_body,p.body) AS body,CASE WHEN e.reply_id IS NULL THEN 0 ELSE 1 END AS staff"+
    " FROM support_entries e JOIN support_tickets t ON t.ticket_id=e.ticket_id LEFT JOIN platform_messages p ON p.message_id=e.reply_id AND p.member_id=t.member_id"+
    " WHERE e.ticket_id=? AND e.sequence_num<? ORDER BY e.sequence_num DESC LIMIT 30",[id,before??item.revision+1])
  return {...item,entries:entries.reverse()}
}

async function appendReply(tx:Executor,input:z.infer<typeof reply>,author:{member:string}|{operator:string,member?:string,operatorMember?:string}){
  const {id,body,revision}=input
  const staff="operator" in author
  const [item]=await tx.rows<{member_id:string,revision:number}>(
    "SELECT member_id,revision FROM support_tickets WHERE ticket_id=?"+(tx.driver==="mysql"?" FOR UPDATE":""),[id])
  if(!item||!staff&&author.member!==item.member_id)throw new AppError(404,"找不到该工单。")
  if(staff&&(author.operatorMember===item.member_id||author.member===item.member_id))throw new AppError(403,"不能回复自己的工单。")
  if(item.revision!==revision)throw new AppError(409,"工单有新消息，请查看后重新发送。")
  const now=Date.now()
  const message=staff?randomUUID():null
  if(message){
    await tx.run("INSERT INTO platform_messages(message_id,member_id,kind,title,body,created_at,published_at) VALUES(?,?,'ticket','',?,?,NULL)",[message,item.member_id,body,now])
    await tx.run("INSERT INTO message_targets(message_id,section_name,destination) VALUES(?,'support',?)",[message,"account/support?ticket="+id])
  }
  await tx.run("INSERT INTO support_entries(ticket_id,sequence_num,created_at,member_body,reply_id) VALUES(?,?,?,?,?)",[id,revision+1,now,staff?null:body,message])
  // The current staff reply drives existing unread badges. A follow-up returns this ticket to the staff queue.
  await tx.run("UPDATE support_tickets SET revision=revision+1,updated_at=?,reply_id=? WHERE ticket_id=?",[now,message,id])
  if(staff)await recordChange(tx,author.operator,"回复工单",id,"工单已回复")
  return {ok:true,revision:revision+1}
}

export function registerSupport(app:FastifyInstance,db:Database){
  app.get("/api/v1/account/support",async req=>db.transaction(async tx=>{
    const user=await requireMember(tx,req)
    const query=ticketQuery.parse(req.query)
    if(query.ticket){
      // Resolve bookmarked tickets for clients using the original paged endpoint.
      const [target]=await tx.rows<{updated:number}>("SELECT updated_at AS updated FROM support_tickets WHERE member_id=? AND ticket_id=?",[user.member_id,query.ticket])
      if(!target)throw new AppError(404,"找不到该工单。")
      const [row]=await tx.rows<{position:number}>("SELECT COUNT(*) AS position FROM support_tickets WHERE member_id=? AND (updated_at>? OR (updated_at=? AND ticket_id<?))",[user.member_id,target.updated,target.updated,query.ticket])
      query.page=Math.floor(Number(row.position)/10)+1
      query.status="all"
    }
    return listTickets(tx,query.page,{member:user.member_id,status:query.status})
  }))
  app.get("/api/v1/account/support/:id",async req=>db.transaction(async tx=>{
    const user=await requireMember(tx,req)
    return thread(tx,req.params,req.query,user.member_id)
  }))
  app.post("/api/v1/account/support/read",{onRequest:app.csrfProtection,config:rate(60)},async req=>{
    const {id,expectedMember,revision}=read.parse(req.body)
    return db.transaction(async tx=>{
      const user=await requireMember(tx,req)
      if(user.member_id!==expectedMember)throw new AppError(409,"登录账号已切换，请刷新后重试。")
      const [row]=await tx.rows<{reply_id:string|null,revision:number}>("SELECT reply_id,revision FROM support_tickets WHERE member_id=? AND ticket_id=?",[user.member_id,id])
      if(!row)throw new AppError(404,"找不到该工单。")
      if(revision!==undefined&&row.revision!==revision)return {ok:false}
      if(!row.reply_id)throw new AppError(404,"找不到该工单。")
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
      const id=randomUUID(),now=Date.now()
      await tx.run("INSERT INTO support_tickets(ticket_id,member_id,title,body,created_at,updated_at) VALUES(?,?,?,?,?,?)",[id,user.member_id,title,body,now,now])
      return {id}
    })
  })
  app.post("/api/v1/account/support/reply",{onRequest:app.csrfProtection,config:rate(15)},async req=>{
    const input=followUp.parse(req.body)
    safeContent(input.body)
    return db.transaction(async tx=>{
      const user=await requireMember(tx,req)
      if(user.member_id!==input.expectedMember)throw new AppError(409,"登录账号已切换，请刷新后重试。")
      return appendReply(tx,input,{member:user.member_id})
    })
  })
  app.get("/api/v1/ops/support",async req=>{
    operator(req)
    const {page,status}=opsQuery.parse(req.query)
    return db.transaction(tx=>listTickets(tx,page,{status}))
  })
  app.get("/api/v1/ops/support/:id",async req=>{
    operator(req)
    return db.transaction(tx=>thread(tx,req.params,req.query))
  })
  app.post("/api/v1/ops/support/reply",{onRequest:app.csrfProtection,config:rate(30)},async req=>{
    const actor=operator(req)
    const input=staffReply.parse(req.body)
    safeContent(input.body)
    return db.transaction(tx=>appendReply(tx,input,{operator:actor,member:req.session.memberId,operatorMember:req.session.operatorMember}))
  })
}
