import {tr} from "../i18n"
import {TicketConversation,TicketList} from "../support"
import type {TicketStatus} from "../support-types"
import {useOps} from "./context"
import {opsLocation} from "./location"
import {useOpsLocation} from "./use-location"

export function SupportPanel(){
  const {busy,save}=useOps()
  const route=useOpsLocation()
  const id=route.view==="ticket"&&/^[\da-f-]{36}$/i.test(route.id)?route.id:""
  const filter=route.params.get("status")
  const status=filter==="all"||filter==="answered"?filter:"pending"
  const requested=route.params.get("page")??""
  const page=/^[1-9]\d{0,5}$/.test(requested)?Number(requested):1
  function move(next:number,scope:TicketStatus,ticket=""){
    const params=new URLSearchParams()
    if(scope!=="pending")params.set("status",scope)
    if(next>1)params.set("page",String(next))
    const path=ticket?opsLocation("support","ticket",ticket):opsLocation("support",params.size?"list":"")
    location.hash=path+(params.size?"?"+params.toString():"")
  }
  return <section className="ops-block mail-panel min-w-0 wrap-anywhere">
    {id?<TicketConversation key={id} staff id={id} back={()=>move(page,status)} busy={busy}
      onReply={async input=>!!(await save("support/reply",input,tr("工单已回复")))}/>:<>
      <p className="ticket-hint">{tr("待回复工单按最后一条用户消息的时间从早到晚排列。")}</p>
      <TicketList staff page={page} status={status} disabled={busy} move={move} open={(row,current)=>move(current,status,row.id)}/>
    </>}
  </section>
}
