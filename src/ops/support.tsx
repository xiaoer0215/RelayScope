import {useState} from "react"
import {Send} from "lucide-react"
import {tr} from "../i18n"
import {TicketList} from "../support"
import {Button} from "../ui/button"
import {useOps} from "./context"

export function SupportPanel(){
  const {busy,save}=useOps()
  const [revision,refresh]=useState(0)
  return <section className="ops-block mail-panel">
    <p className="ticket-hint">{tr("待回复工单按提交时间从早到晚排列。回复仅在提交人的工单中显示。")}</p>
    <TicketList revision={revision} disabled={busy} replyForm={row=>
      <form className="member-form ticket-reply" onSubmit={async event=>{
        event.preventDefault()
        const form=event.currentTarget
        const body=String(new FormData(form).get("body")??"").trim()
        if(await save("support/reply",{id:row.id,body},tr("工单已回复"))){
          form.reset()
          refresh(n=>n+1)
        }
      }}>
        <label>{tr("平台回复")}<textarea name="body" required maxLength={2000} rows={4} disabled={busy}/></label>
        <footer><Button disabled={busy} type="submit" size="sm"><Send/>{tr("回复工单")}</Button></footer>
      </form>}/>
  </section>
}
