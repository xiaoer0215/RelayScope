import type {Executor} from "./database.ts"

export type PublicAnnouncement={id:string,title:string,body:string,createdAt:number,topBar:number,popup:number}

const published="SELECT p.message_id AS id,p.title,p.body,p.created_at AS createdAt,COALESCE(a.top_bar,0) AS topBar,COALESCE(a.popup,0) AS popup FROM platform_messages p LEFT JOIN announcement_placement a ON a.message_id=p.message_id WHERE p.kind='announcement' AND p.member_id IS NULL AND p.published_at IS NOT NULL"

export function recentAnnouncements(db:Executor){
  return db.rows<PublicAnnouncement>(published+" ORDER BY p.created_at DESC,p.message_id LIMIT 50")
}

export async function publicAnnouncement(db:Executor,id:string){
  if(!/^[a-zA-Z0-9_-]{1,70}$/.test(id))return
  const [row]=await db.rows<PublicAnnouncement>(published+" AND p.message_id=?",[id])
  if(row?.id===id)return row
}
