import {useConfirm} from "../ui/confirm"
import {tr} from "../i18n"
import {grantSummary} from "../grant-summary"
import {LockKeyhole} from "lucide-react"
import {GrantResult,ProbeFrequency} from "./probing"
import {GrantPlanEditor,grantPlanLabel} from "../grant-plan"
import {timestamp} from "../api"
import {Block,Grid,Flag,useOps} from "./context"
export function Grants(){
 const confirmAction=useConfirm()
 const {data,busy,save}=useOps()
 const name=(service:string)=>data.services.find(p=>p.id===service)?.name??service
 const modelName=(id:string)=>data.models.find(m=>m.id===id)?.name??id
 return <div className="grid min-w-0 gap-(--work-gap) [&>.ops-block]:mb-0">
  <ProbeFrequency key={data.policy.revision}/>
  <Block title={tr("授权与探测")} hint={tr("按服务商、分组与型号管理。调整全局频率后，原授权范围继续生效。")}
    action={<Flag on={data.vaultEnabled}>{data.vaultEnabled?tr("托管已配置"):tr("托管未配置")}</Flag>}>
   <Grid items={data.grants} terms={row=>[name(row.service),modelName(row.model),row.summary,grantSummary(row.summary)].join(" ")} placeholder={tr("搜索授权记录")}
    headers={[tr("服务商 / 分组"),tr("检测型号"),tr("授权范围"),tr("状态"),tr("最近结果"),tr("操作")]} render={row=>{
      const expired=!row.consentedAt&&Date.now()>=row.expiresAt
      const valid=!!row.consentedAt&&!row.revokedAt
      return <tr key={row.id}>
       <td><b>{name(row.service)}</b><small>{data.services.find(p=>p.id===row.service)?.groups.find(g=>g.id===row.group)?.name??row.group}</small></td>
       <td>{modelName(row.model)}</td>
       <td>{valid?"API"+(row.website?tr(" + 官网"):"")+(row.suiteEnabled?" · "+grantPlanLabel(row):""):"—"}{row.website&&<small>{row.website}</small>}</td>
       <td><Flag on={valid}>{row.revokedAt?tr("已撤销"):expired?tr("已过期"):row.consentedAt?tr("已授权"):tr("待确认")}</Flag>
         <small>{timestamp(row.revokedAt??row.consentedAt??row.createdAt)}</small></td>
       <td className="ops-wrap min-w-0 tabular-nums"><GrantResult grant={row}/></td>
       <td><div className="ops-links items-center">
        <GrantPlanEditor row={row} area="ops" title={[name(row.service),data.services.find(p=>p.id===row.service)?.groups.find(g=>g.id===row.group)?.name??row.group,modelName(row.model)].join(" · ")}
          busy={busy} save={input=>save("grants/preset",input,tr("探测方案已更新"))}/>
        {valid&&<button disabled={busy||!!row.nextRun&&row.nextRun>Date.now()} onClick={async()=>{
          if(data.mode==="live"&&!await confirmAction(tr("此次探测将使用供应商授权额度，确认执行？")))return
          await save("run",{id:row.id},tr("已完成本次探测"))
        }}>{tr("立即探测")}</button>}
        {!row.revokedAt&&!expired&&<button className="danger" disabled={busy} onClick={async()=>{
          if(!await confirmAction(tr("确认撤销授权并清除托管内容？")))return
          await save("revoke",{id:row.id},tr("已撤销授权并清除托管内容"))
        }}>{tr("撤销")}</button>}
       </div></td>
      </tr>
    }}/>
   <p className="ops-help ops-inline border-t border-ops-divider"><LockKeyhole size={14}/>{tr("后台不展示令牌、密文、撤销码或个人请求原文。")}</p>
  </Block>
 </div>
}
