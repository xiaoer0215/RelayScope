import {tr} from "../i18n"
import {useState} from "react"
import {Plus,LockKeyhole} from "lucide-react"
import {GrantResult,ProbeFrequency} from "./probing"
import {timestamp} from "../api"
import {Block,Grid,Flag,useOps} from "./context"
import {ProviderPicker} from "../provider-picker"
import {Button} from "../ui/button"
import {NativeSelect} from "../ui/native-select"

type Invite={id:string,expiresAt:number,code:string}
export function Grants(){
 const {data,busy,save}=useOps()
 const available=data.services.filter(p=>p.active&&p.groups.length>0&&(!p.simulated||data.mode==="demo")&&data.probeOrigins.includes(new URL(p.access).origin))
 const lines=data.settings.lines.filter(l=>l.enabled)
 const [service,choose]=useState("")
 const [group,setGroup]=useState("")
 const [model,setModel]=useState("")
 const line=lines[0].id
 const [invite,display]=useState<Invite>()
 const selected=available.find(p=>p.id===service)??available[0]
 const g=selected?.groups.find(item=>item.id===group)??selected?.groups[0]
 const chosen=g?.modelIds.includes(model)?model:g?.modelIds[0]
 const name=(service:string)=>data.services.find(p=>p.id===service)?.name??service
 const modelName=(id:string)=>data.models.find(m=>m.id===id)?.name??id
 return <>
  <ProbeFrequency key={data.policy.revision}/>
  <Block title={tr("创建供应商邀请")} hint={tr("供应商可通过邀请码自行授权。已获得专用令牌时，可在服务商编辑页接入。")}
    action={<Flag on={data.vaultEnabled}>{data.vaultEnabled?tr("托管已配置"):tr("托管未配置")}</Flag>}>
    {selected&&g?<form className="grant-form" onSubmit={async e=>{
      e.preventDefault()
      const next=await save<Invite>("invites",{service:selected.id,group:g.id,model:chosen,line},tr("已创建一次性邀请"))
      if(next)display(next)
    }}>
     <div className="form-grid">
       <div className="lab-label">{tr("服务商")}<ProviderPicker items={available} selected={selected} onPick={p=>{choose(p.id);setGroup("");setModel("")}}/></div>
       <label>{tr("分组")}<NativeSelect value={g.id} onChange={e=>{setGroup(e.target.value);setModel("")}}>{selected.groups.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</NativeSelect></label>
       <label>{tr("检测型号")}<NativeSelect value={chosen} onChange={e=>setModel(e.target.value)}>{g.modelIds.map(id=><option key={id} value={id}>{modelName(id)}</option>)}</NativeSelect></label>
     </div>
     <div className="ops-inline ops-links">
       <Button type="submit" disabled={busy||!data.vaultEnabled}><Plus/>{tr("生成邀请")}</Button>
       <a href="/supplier" target="_blank" rel="noreferrer">{tr("打开供应商授权页")}</a><span className="ops-help">{selected.access}</span>
     </div>
    </form>:<p className="ops-empty">{tr("暂无符合条件的邀请对象。请先核实分组与型号，并在部署配置中允许该站点的 API 来源。")}</p>}
    {invite&&<div className="code-once"><b>{tr("仅显示一次 · 有效至")} {timestamp(invite.expiresAt)}</b><code>{invite.code}</code>
      <p>{tr("请通过可信渠道将此码和授权页地址交给对应供应商。请勿放入网址或公开发布。")}</p>
      <button onClick={()=>display(undefined)}>{tr("我已记下，隐藏邀请码")}</button>
    </div>}
  </Block>
  <Block title={tr("授权与探测")} hint={tr("按服务商、分组与型号管理。调整全局频率后，原授权范围继续生效。")}>
   <Grid items={data.grants} terms={row=>[name(row.service),modelName(row.model),row.summary].join(" ")} placeholder={tr("搜索授权记录")}
    headers={[tr("服务商 / 分组"),tr("检测型号"),tr("授权范围"),tr("状态"),tr("最近结果"),tr("操作")]} render={row=>{
      const expired=!row.consentedAt&&Date.now()>=row.expiresAt
      const valid=!!row.consentedAt&&!row.revokedAt
      return <tr key={row.id}>
       <td><b>{name(row.service)}</b><small>{data.services.find(p=>p.id===row.service)?.groups.find(g=>g.id===row.group)?.name??row.group}</small></td>
       <td>{modelName(row.model)}</td>
       <td>{valid?"API"+(row.website?tr(" + 官网"):"")+(row.suiteEnabled?tr(" + 验真"):""):"—"}{row.website&&<small>{row.website}</small>}</td>
       <td><Flag on={valid}>{row.revokedAt?tr("已撤销"):expired?tr("已过期"):row.consentedAt?tr("已授权"):tr("待确认")}</Flag>
         <small>{timestamp(row.revokedAt??row.consentedAt??row.createdAt)}</small></td>
       <td className="ops-wrap"><GrantResult grant={row}/></td>
       <td><div className="ops-links">
        {valid&&<button disabled={busy||!!row.nextRun&&row.nextRun>Date.now()} onClick={async()=>{
          if(data.mode==="live"&&!confirm(tr("此次探测将使用供应商授权额度，确认执行？")))return
          await save("run",{id:row.id},tr("已完成本次探测"))
        }}>{tr("立即探测")}</button>}
        {!row.revokedAt&&!expired&&<button className="danger" disabled={busy} onClick={async()=>{
          if(!confirm(tr("确认撤销授权并清除托管内容？")))return
          if(await save("revoke",{id:row.id},tr("已撤销授权并清除托管内容")))display(undefined)
        }}>{tr("撤销")}</button>}
       </div></td>
      </tr>
    }}/>
   <p className="ops-help ops-inline"><LockKeyhole size={14}/>{tr("后台不展示令牌、密文、撤销码或个人请求原文。")}</p>
  </Block>
 </>
}
