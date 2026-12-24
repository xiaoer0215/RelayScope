import {useEffect,useState} from "react"
import {LockKeyhole,ShieldCheck} from "lucide-react"
import {tr} from "../i18n"
import {messageFor,post,timestamp} from "../api"
import {documentFields,type CompanyMaterials,type DocumentField,permissions,permissionKeys,roleNames,type EnterpriseCase,type Permission} from "../access"
import type {Moderation} from "../community"
import {useResource} from "../verify"
import {NativeSelect} from "../ui/native-select"
import {Button} from "../ui/button"
import {Block,Flag,Grid,useOps} from "./context"
import {OpsDialog} from "./dialog"
import {opsLocation} from "./location"
import {useOpsLocation,useReviewDialog} from "./use-location"

type Account=Moderation["members"][number]
const label=(user:Account)=>user.nickname||user.publicId||tr("用户")
const roleLabel=(user:Account)=>user.access?tr(roleNames[user.access.role]):tr("普通用户")

function RoleEditor({user,close}:{user:Account,close:()=>void}){
  const {data,busy,save}=useOps()
  const [role,choose]=useState(user.access?.role??"member")
  const [selected,select]=useState<Permission[]>(user.access?.role==="admin"?user.access.permissions:[])
  const owner=data.access.role==="owner"
  return <Block title={tr("设置管理权限")+" · "+label(user)} hint={tr("变更在下一次请求时生效。仅系统主可以授予或撤销超级管理员权限。")}>
    <form className="govern-form" onSubmit={async event=>{
      event.preventDefault()
      if(await save("access",{id:user.id,role,permissions:role==="admin"?selected:[]},tr("管理权限已更新")))close()
    }}>
      <label>{tr("账号角色")}<NativeSelect name="role" value={role} onChange={e=>choose(e.target.value)}>
        <option value="member">{tr("普通用户")}</option>
        <option value="admin">{tr("版块管理员")}</option>
        {owner&&<option value="superadmin">{tr("超级管理员")}</option>}
      </NativeSelect></label>
      {role==="admin"&&<fieldset className="section-permissions grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(180px,100%),1fr))] gap-x-5 gap-y-2.5 rounded-md border px-[18px] pt-3.5 pb-4">
        <legend className="px-[5px] font-[560]">{tr("允许管理的版块")}</legend>
        {permissionKeys.map(key=><label key={key} className="govern-toggle"><input type="checkbox" name={key} checked={selected.includes(key)}
          onChange={e=>select(e.target.checked?[...selected,key]:selected.filter(k=>k!==key))}/>{tr(permissions[key])}</label>)}
      </fieldset>}
      {role==="member"&&user.access&&<p>{tr("保存后将立即撤销该账号的工作台权限。")}</p>}
      {role==="superadmin"&&<p>{tr("可管理全部业务版块及版块管理员。系统主专属操作仍由系统主执行。")}</p>}
      <footer>
        <Button variant="outline" type="button" onClick={close}>{tr("取消")}</Button>
        <Button disabled={busy||role==="admin"&&!selected.length} type="submit"><ShieldCheck/>{tr("保存权限")}</Button>
      </footer>
    </form>
  </Block>
}

export function AccessManagement(){
  const {data}=useOps()
  const route=useOpsLocation()
  const editing=route.view==="edit"?route.id:""
  const edit=(id:string)=>{location.hash=opsLocation("access",id?"edit":"",id)}
  const [onlyAdmins,filter]=useState(false)
  const list=data.community.members
  const current=list.find(m=>m.id===editing&&(m.enabled||m.access)&&m.publicId!==data.actor&&(m.access?.role!=="superadmin"||data.access.role==="owner"))
  if(current)return <RoleEditor key={current.id} user={current} close={()=>edit("")}/>
  return <>
    <Block title={tr("管理权限")} hint={tr("系统主保留最高权限。按职责分配版块，撤销权限不会删除用户账号。")}>
      <div className="govern-callout flex flex-wrap items-center gap-2 bg-slate-50 px-[21px] py-3 text-[13px] leading-[1.7] text-[#57667a] max-[781px]:p-3.5"><LockKeyhole size={15}/>{tr("当前身份")} · {tr(roleNames[data.access.role])}</div>
      <Grid items={list.filter(m=>!onlyAdmins||m.access)} terms={m=>[m.publicId,m.nickname,m.handle].join(" ")} placeholder={tr("搜索公开 ID、昵称或登录账号")}
        filters={<label className="govern-toggle"><input type="checkbox" checked={onlyAdmins} onChange={e=>filter(e.target.checked)}/>{tr("仅管理员")}</label>}
        headers={[tr("用户"),tr("角色"),tr("管理范围"),tr("状态"),tr("操作")]} render={m=><tr key={m.id}>
          <td><b>{label(m)}</b><small>{m.publicId!==label(m)?m.publicId:m.handle}</small></td>
          <td>{roleLabel(m)}</td>
          <td className="ops-wrap">{!m.access?"—":m.access.role==="admin"?m.access.permissions.map(k=>tr(permissions[k])).join(" · "):tr("全部业务版块")}</td>
          <td><Flag on={m.enabled}>{m.enabled?tr("正常"):tr("已停用")}</Flag></td>
          <td><button disabled={!m.enabled&&!m.access||m.access?.role==="superadmin"&&data.access.role!=="owner"||m.publicId===data.actor}
            onClick={()=>{edit(m.id);window.scrollTo(0,0)}}>{tr("设置权限")}</button></td>
        </tr>}/>
    </Block>
  </>
}

const companyStages={approved:"已通过",pending:"待审核",rejected:"未通过",revoked:"已撤销"}
function CompanyDecision({item,close,finish}:{item:EnterpriseCase,close:()=>void,finish:()=>void}){
  const {busy,save,fail}=useOps()
  const [note,write]=useState("")
  const [reading,setReading]=useState(false)
  const [materials,display]=useState<CompanyMaterials>()
  useEffect(()=>{
    if(!materials)return
    const timer=window.setTimeout(()=>display(undefined),900000)
    const clear=()=>display(undefined)
    window.addEventListener("pagehide",clear)
    return ()=>{clearTimeout(timer);window.removeEventListener("pagehide",clear)}
  },[materials])
  async function inspect(){
    if(materials){display(undefined);return}
    setReading(true)
    try{display(await post<CompanyMaterials>("ops/companies/materials",{id:item.id}))}
    catch(error){fail(messageFor(error))}
    finally{setReading(false)}
  }
  async function decide(stage:"approved"|"revoked"|"rejected"){
    if(!note.trim()||busy)return
    if(await save("companies",{id:item.id,stage,note},tr("企业认证状态已更新")))finish()
  }
  return <>
    <div className="govern-form">
      <dl className="case-fields">
        <div><dt>{tr("认证类型")}</dt><dd>{item.kind==="merchant"?tr("商家认证"):tr("企业认证")}</dd></div>
        <div><dt>{tr("登记编号")}</dt><dd><bdi>{item.registration}</bdi></dd></div>
        {item.stage==="pending"&&item.expiresAt&&<div><dt>{tr("资料到期")}</dt><dd>{timestamp(item.expiresAt)}</dd></div>}
        {item.note&&<div><dt>{tr("处置记录")}</dt><dd>{item.note==="核验资料已过期并清除，请重新提交。"||item.note==="申请人已撤回，核验资料已清除。"?tr(item.note):item.note}</dd></div>}
      </dl>
      {item.stage==="pending"&&(item.expiresAt&&item.expiresAt>Date.now()?<>
        <Button type="button" className="h-auto! min-h-9 max-w-full py-2 whitespace-normal wrap-anywhere" variant={materials?"outline":"default"} disabled={busy||reading} onClick={inspect} aria-expanded={!!materials}><LockKeyhole size={14}/>{reading?tr("正在加载…"):tr(materials?"收起核验资料":"查看证件图片与核验资料（记录访问）")}</Button>
        {materials&&<section className="case-private min-w-0 wrap-anywhere">
          <dl className="case-fields">
            <div><dt>{tr("法定代表人姓名")}</dt><dd><bdi>{materials.representative}</bdi></dd></div>
            <div><dt>{tr("经办人姓名")}</dt><dd><bdi>{materials.agent}</bdi></dd></div>
            <div><dt>{tr("联系电话或邮箱")}</dt><dd><bdi>{materials.contact}</bdi></dd></div>
            <div><dt>{tr("核验说明")}</dt><dd><bdi>{materials.evidence}</bdi></dd></div>
          </dl>
          <div className="case-attachments">{(Object.keys(documentFields) as DocumentField[]).map(key=>materials[key]&&<details key={key} className="group/attachment min-w-0 open:col-span-full">
            <summary className="cursor-pointer wrap-anywhere focus-visible:outline-2 focus-visible:outline-(--field-focus)">{tr(documentFields[key])}
              <img className="group-open/attachment:hidden" draggable={false} alt="" src={"data:image/webp;base64,"+materials[key]}/>
            </summary>
            <img draggable={false} alt={tr(documentFields[key])} src={"data:image/webp;base64,"+materials[key]}/>
          </details>)}</div>
        </section>}
      </>:<p role="status">{tr("认证资料已清除或未提交。")}</p>)}
      {["pending","approved"].includes(item.stage)&&<label>{tr("处理意见")}<textarea rows={3} required maxLength={450} value={note} onChange={e=>write(e.target.value)} placeholder={tr("说明核验依据，反馈给申请人。")}/></label>}
      <footer>
        <Button variant="outline" onClick={close}>{tr("关闭")}</Button>
        {item.stage==="pending"&&<>
          <Button variant="outline" disabled={busy||!note.trim()} onClick={()=>decide("rejected")}>{tr("驳回")}</Button>
          <Button disabled={busy||!materials||!note.trim()} onClick={()=>decide("approved")}>{tr("核验通过")}</Button>
        </>}
        {item.stage==="approved"&&<Button disabled={busy||!note.trim()} onClick={()=>decide("revoked")}>{tr("撤销认证")}</Button>}
      </footer>
    </div>
  </>
}
export function Companies(){
  const [revision,refresh]=useState(0)
  const {item:rows,error}=useResource<EnterpriseCase[]>("ops/companies",revision)
  const [selected,show]=useReviewDialog("companies")
  const current=rows?.find(item=>item.id===selected)
  return <>
    <OpsDialog open={!!selected} onOpenChange={value=>{if(!value)show("")}} title={current?.name??tr("企业认证")}
      description={current?current.member+" · "+tr(companyStages[current.stage]):undefined}>
      {!current?<p className="ops-inline" role={error?"alert":"status"}>{error||tr(rows?"暂无记录":"正在加载…")}</p>:<CompanyDecision key={current.id} item={current} close={()=>show("")} finish={()=>{show("");refresh(n=>n+1)}}/>}
    </OpsDialog>
    <Block title={tr("企业与商家认证")} hint={tr("人工核对企业登记与申请人关系。认证独立于站点归属，请勿公开核验材料。")}>
      {error?<p className="ops-inline" role="alert">{error}</p>:rows?
        <Grid items={rows} terms={r=>[r.member,r.name,r.registration].join(" ")} placeholder={tr("搜索企业、登记编号或公开 ID")}
          headers={[tr("企业全称"),tr("申请人"),tr("类型"),tr("提交时间"),tr("状态"),tr("操作")]} render={row=><tr key={row.id}>
            <td className="ops-wrap">{row.name}</td><td>{row.member}</td>
            <td>{row.kind==="merchant"?tr("商家认证"):tr("企业认证")}</td>
            <td>{timestamp(row.createdAt)}</td><td><Flag on={row.stage==="approved"}>{tr(companyStages[row.stage])}</Flag></td>
            <td><button onClick={()=>show(row.id)}>{row.stage==="pending"?tr("复核"):tr("查看")}</button></td>
          </tr>}/>:<p className="ops-inline">{tr("正在加载…")}</p>}
    </Block>
  </>
}
