import {createHmac,randomBytes,randomUUID} from "node:crypto"
import {batchInsert,type Executor,type SqlValue} from "./database.ts"
import type {ServiceRecord} from "../src/contracts.ts"
import type {Model} from "../src/data.ts"

const day=86400000
const examples=[
  [5,"按接入说明配好了第一个客户端，分组和模型能对应上。"],
  [4,"日常用来改代码，切换分组后要记得同时更换密钥。"],
  [5,"分组页标出了倍率，对照用量记录很方便。"],
  [3,"上周遇到过两次中断，恢复后可以继续用了，希望补充故障通知。"],
  [4,"刚接入时选错了协议，按文档重新配置后可以正常对话。"],
  [4,"短对话很稳定，长对话建议先小范围试用。"],
  [5,"给团队单独建了测试组，账单明细能核对。"]
] as const

// Only synthetic .example sites receive fixtures. This transaction never replaces existing rows.
export async function seedDemoCommunity(tx:Executor,services:ServiceRecord[],models:Model[],end:number){
  const sites=services.filter(s=>s.simulated&&s.active&&s.domain.endsWith(".example"))
  if(!sites.length)return
  const date=(time:number)=>new Date(time+28800000).toISOString().slice(0,10)
  const until=Math.min(end,Date.now()-day)
  const existing=new Set((await tx.rows("SELECT DISTINCT day_label FROM visit_counts WHERE day_label>=?",[date(until-6*day)])).map(row=>row.day_label))
  const visits:SqlValue[][]=[]
  for(let offset=6;offset>=0;offset--){
    const current=until-offset*day
    const label=date(current)
    if(existing.has(label))continue
    let total=0
    for(const p of sites){
      if(p.listedAt&&date(p.listedAt)>label)continue
      const n=p.index+1
      const value=(n*307+offset*187+n*offset*97)%911
      const count=Math.max(1,Math.floor((value+170)/(Math.sqrt(n)*6)))
      const out=Math.floor(count*(.19+(value%33)/100))
      const details=count-Math.floor(out*.25)
      total+=count
      visits.push([label,"heat:"+p.id,count],[label,"view:"+p.id,details])
      if(out)visits.push([label,"out:"+p.id,out])
    }
    if(total)visits.push([label,"site",Math.ceil(total*.63)])
  }
  await batchInsert(tx,"INSERT INTO visit_counts(day_label,scope_id,visitors)",visits)
  const names=["松果","方格","白露","云笔记","七月","南风","读码人","星海","栗子","橙子","山竹","微光","橘子","点阵","竹叶","青石"]
  const members=names.map(name=>[randomUUID(),"演示·"+name])
  const applicants=(await tx.rows("SELECT DISTINCT service_id FROM service_claims")).map(r=>r.service_id)
  const selected=sites.filter(s=>!s.verifiedOwner&&!applicants.includes(s.id)&&s.groups.some(g=>g.modelIds.length)).slice(0,3)
  const sellers=selected.map((_,i)=>[randomUUID(),"演示·商家"+(i+1)])
  await batchInsert(tx,"INSERT INTO members(member_id,handle,handle_key,password_hash,viewer_id,joined_at,enabled,epoch,points,credit)",
    [...members,...sellers].map(([id,handle])=>[id,handle,handle,"disabled.disabled",randomBytes(32).toString("hex"),end-45*day,1,1,0,0]))
  const reviews:SqlValue[][]=[]
  for(const p of sites){
    const count=p.index===0?5:p.index<12?2+p.index%3:p.index%8===1||p.index>1013?1+p.index%2:0
    const since=p.listedAt??end-7*day
    if(since>end)continue
    for(let i=0;i<count;i++){
      const author=members[(p.index*3+i*5)%members.length]
      const [stars,body]=examples[(p.index*11+i*3)%examples.length]
      const time=end-Math.min(end-since,((p.index+1)*43+i*991)*60000)
      reviews.push([randomUUID(),author[0],p.id,stars,body,"approved",time])
    }
  }
  await batchInsert(tx,"INSERT INTO service_reviews(review_id,member_id,service_id,stars,body,stage,updated_at)",reviews)
  for(const [index,site] of selected.entries()){
    const member=sellers[index][0],claim=randomUUID(),id=randomUUID()
    const at=end-(index+1)*3600000
    await tx.run("INSERT INTO service_claims(claim_id,member_id,service_id,domain,proof,stage,created_at,verified_at,updated_at,note) VALUES(?,?,?,?,?,'approved',?,?,?,?)",
      [claim,member,site.id,site.domain,"demo-only",at-1800000,at-900000,at,"演示商家认证"])
    await tx.run("INSERT INTO service_owners(service_id,member_id,claim_id,domain,verified_at) VALUES(?,?,?,?,?)",[site.id,member,claim,site.domain,at])
    const group=site.groups.find(g=>g.modelIds.length)!
    const model=models.find(m=>m.id===group.modelIds[0])!
    const amount=200,total=[60,30,50][index]
    const [kind,title,details]=[
      ["trial",model.name+" 在线体验","使用商家提供的体验名额完成一次对话。仅模拟回答，无需填写密钥。"],
      ["voucher","开发者体验卡","领取个人演示卡密，可在用户中心重新查看。示例卡密不能在外部网站兑换。"],
      ["credit","新用户体验额度","每个账户可领取一次，余额会进入本站的演示钱包。"]
    ][index]
    const scope=kind==="trial"?{base:site.access,group:group.id,model:model.id,alias:model.alias,protocol:group.protocol}:kind==="credit"?{amount}:{}
    await tx.run("INSERT INTO offers(offer_id,member_id,service_id,kind,title,details,total,remaining,stage,created_at,updated_at,scope,ciphertext,note) VALUES(?,?,?,?,?,?,?,?,'approved',?,?,?,NULL,'演示活动')",
      [id,member,site.id,kind,title,details,total,total,at,at,JSON.stringify(scope)])
    if(kind==="credit"){
      await batchInsert(tx,"INSERT INTO member_ledger(entry_id,member_id,event_name,points,credit,created_at)",[
        ["demo-"+id,member,"演示活动预算",0,amount*total,at-1],["fund-"+id,member,"预留赠送额度",0,-amount*total,at]
      ])
    }else if(kind==="voucher"){
      const cards=Array.from({length:total},()=>{
        const card=randomUUID()
        return [card,id,createHmac("sha256","demo").update("DEMO-"+card.slice(0,8)).digest("hex"),null]
      })
      await batchInsert(tx,"INSERT INTO voucher_inventory(card_id,offer_id,secret_hash,ciphertext)",cards)
    }
  }
}
