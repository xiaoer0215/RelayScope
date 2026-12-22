import {randomUUID} from "node:crypto"
import type {Executor} from "./database.ts"
import type {Message,MessageSummary} from "../src/community.ts"

// Called in the same transaction as the successful business state transition.
export async function notifyMember(tx:Executor,memberId:string,section:string,title:string,body:string,href?:string){
  if(!/^[a-z]{1,32}$/.test(section)||href&&(!/^(?:account(?:\/[a-z]+)?|site\/[a-z0-9_-]+)(?:\?[a-zA-Z0-9_=&-]+)?$/.test(href)||href.length>320))
    throw new Error("Invalid notification target")
  const id=randomUUID(),now=Date.now()
  await tx.run("INSERT INTO platform_messages(message_id,member_id,kind,title,body,created_at,published_at) VALUES(?,?,'direct',?,?,?,?)",
    [id,memberId,title,body,now,now])
  await tx.run("INSERT INTO message_targets(message_id,section_name,destination) VALUES(?,?,?)",[id,section,href??""])
  return id
}

export function welcomeMember(tx:Executor,member:string){
  return notifyMember(tx,member,"profile","欢迎加入","账号已创建。你可以设置昵称和头像，也可以在用户中心查看检测记录、评价和工单。","account/profile")
}

// Ticket replies created before the dedicated support view were published as
// direct messages. Their ticket relation is authoritative even without a target.
const inboxScope=" WHERE p.published_at IS NOT NULL AND (p.member_id IS NULL OR p.member_id=?)"+
  " AND (n.section_name IS NULL OR n.section_name<>'support') AND NOT EXISTS (SELECT 1 FROM support_tickets t WHERE t.reply_id=p.message_id)"
const targets=" LEFT JOIN message_targets n ON n.message_id=p.message_id"
const inbox=" FROM platform_messages p LEFT JOIN message_reads r ON r.message_id=p.message_id AND r.member_id=?"+targets+inboxScope
export async function memberMessages(tx:Executor,member:string,page=1,unreadSection?:string,unreadOnly=false){
  const rows=await tx.rows<Omit<Message,"read">&{isRead:number}>(
    "SELECT p.message_id AS id,p.kind,p.title,p.body,p.created_at AS createdAt,n.section_name AS section,n.destination AS href,"+
    "CASE WHEN r.message_id IS NULL THEN 0 ELSE 1 END AS isRead"+inbox+
    (unreadSection?" AND n.section_name=? AND r.message_id IS NULL":unreadOnly?" AND r.message_id IS NULL":"")+
    " ORDER BY p.created_at DESC,p.message_id DESC "+(unreadSection?"LIMIT 3":"LIMIT 100 OFFSET "+(page-1)*100),
    unreadSection?[member,member,unreadSection]:[member,member])
  return rows.map(({isRead,...row})=>({...row,read:!!isRead}))
}

export async function messageSummary(tx:Executor,member:string):Promise<MessageSummary>{
  const counts=await tx.rows<{section:string|null,n:number,unread:number}>(
    "SELECT n.section_name AS section,COUNT(*) AS n,SUM(CASE WHEN r.message_id IS NULL THEN 1 ELSE 0 END) AS unread"+
    inbox+" GROUP BY n.section_name",[member,member])
  const unread:Record<string,number>={messages:0}
  const [tickets]=await tx.rows<{unread:number}>(
    "SELECT COUNT(*) AS unread FROM support_tickets t LEFT JOIN message_reads r ON r.member_id=t.member_id AND r.message_id=t.reply_id"+
    " WHERE t.member_id=? AND t.reply_id IS NOT NULL AND r.message_id IS NULL",[member])
  if(Number(tickets.unread))unread.support=Number(tickets.unread)
  let total=0
  for(const group of counts){
    const n=Number(group.unread)
    total+=Number(group.n)
    unread.messages+=n
    if(group.section&&group.section!=="messages"&&n)unread[group.section]=n
  }
  return {unread,total}
}

export async function markMessagesRead(tx:Executor,member:string,filter:{id:string}|{all:true}|{section:string}){
  const predicate="id" in filter?" AND p.message_id=?":"section" in filter?" AND n.section_name=?":""
  const params=[member,...("id" in filter?[filter.id]:"section" in filter?[filter.section]:[])]
  if("id" in filter){
    const [message]=await tx.rows("SELECT p.message_id FROM platform_messages p"+targets+inboxScope+predicate,params)
    if(!message)return false
  }
  // Keep visibility and receipt creation in the same statement, including when
  // another tab has marked the same message read in the meantime.
  await tx.run("INSERT INTO message_reads(member_id,message_id,read_at) SELECT ?,p.message_id,? FROM platform_messages p"+
    targets+inboxScope+predicate+
    (tx.driver==="mysql"?" ON DUPLICATE KEY UPDATE read_at=message_reads.read_at":" ON CONFLICT(member_id,message_id) DO NOTHING"),
    [member,Date.now(),...params])
  return true
}
