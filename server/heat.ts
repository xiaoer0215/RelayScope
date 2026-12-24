import type {Executor} from "./database.ts"
import type {CheckBrief} from "../src/verification.ts"
import {dateOf} from "./repository.ts"
import {ratingWeight,type ReviewAction} from "../src/access.ts"

import type {HeatSource} from "../src/heat-entries.ts"

type Change="ratings"|"personal"|"probe_score"
export type HeatBreakdown={
  service:string
  daily:(day:string,source:HeatSource,amount:number)=>void
  grants:(start:number,end:number,points:number)=>void
}
export async function logHeat(tx:Executor,service:string,source:HeatSource,day:string,now:number,amount:number,credited?:number){
  // No visitor identifiers, tokens, report IDs, operators or review text belong in this ledger.
  const value=credited===undefined?"CASE WHEN h.imposed_at IS NULL THEN ? ELSE 0 END":"?"
  await tx.run("INSERT INTO heat_entries(service_id,domain,source_name,day_label,effective_day,happened_at,amount,credited) "+
    "SELECT s.service_id,s.domain,?,?,?,?,?,"+value+" FROM services s LEFT JOIN heat_sanctions h ON h.service_id=s.service_id AND h.domain=s.domain WHERE s.service_id=?",
    [source,dateOf(now),day,now,amount,credited??amount,service])
}
export type HeatMonths=Map<string,Map<number,number>>
const monthOf=(day:string)=>Number(day.slice(0,4))*12+Number(day.slice(5,7))-1
const dayMs=86400000

// Daily aggregates keep the ledger independent of the lifetime of reports, grants and review versions.
async function changeDay(tx:Executor,service:string,day:string,column:Change,amount:number,now?:number){
  if(!amount)return
  const mysql=tx.driver==="mysql"
  await tx.run("INSERT INTO service_heat(service_id,day_label,ratings,personal,probe_score) VALUES(?,?,0,0,0) "+
    (mysql?"ON DUPLICATE KEY UPDATE ratings=ratings":"ON CONFLICT(service_id,day_label) DO NOTHING"),[service,day])
  let delta=amount
  if(column==="probe_score"){
    const [prior]=await tx.rows("SELECT probe_score FROM service_heat WHERE service_id=? AND day_label=?"+(mysql?" FOR UPDATE":""),[service,day])
    delta-=Number(prior.probe_score)
    if(delta<=0)return
  }
  const sql=column==="ratings"?"ratings=ratings+?":column==="personal"?
    "personal=personal+?":"probe_score=CASE WHEN probe_score<? THEN ? ELSE probe_score END"
  const values=column==="probe_score"?[amount,amount]:[amount]
  await tx.run("UPDATE service_heat SET "+sql+" WHERE service_id=? AND day_label=?",[...values,service,day])
  if(now!==undefined)await logHeat(tx,service,column,day,now,delta)
}
const starHeat=(stars:number)=>stars?(stars-3)*10:0
// Schema 18 only has the daily roll-up. Its historical timestamps are not individual events.
export async function importRating(tx:Executor,service:string,stars:number,time:number){
  await changeDay(tx,service,dateOf(time),"ratings",starHeat(stars))
}
export async function recordRating(tx:Executor,service:string,oldStars:number,newStars:number,now=Date.now(),previous?:ReviewAction,current?:ReviewAction,day=dateOf(now)){
  await changeDay(tx,service,day,"ratings",starHeat(newStars)*ratingWeight(current)-starHeat(oldStars)*ratingWeight(previous),now)
}
export async function memberRatings(tx:Executor,id:string,enabled:boolean){
  const rows=await tx.rows<{service_id:string,stars:number,action_name:ReviewAction}>("SELECT r.service_id,r.stars,w.action_name FROM service_reviews r LEFT JOIN review_weights w ON w.review_id=r.review_id LEFT JOIN review_conflicts p ON p.review_id=r.review_id WHERE r.member_id=? AND r.stage='approved' AND p.review_id IS NULL ORDER BY r.service_id"+(tx.driver==="mysql"?" FOR UPDATE":""),[id])
  for(const row of rows)await recordRating(tx,row.service_id,enabled?0:row.stars,enabled?row.stars:0,Date.now(),row.action_name,row.action_name)
}

export async function recordPersonalHeat(tx:Executor,service:string,brief:CheckBrief,direction:1|-1){
  if(brief.origin!=="user"||brief.kind!=="full"||brief.verdict!=="consistent"||(brief.score??0)<85)return
  // The short-lived receipt makes unsharing idempotent even across an upgrade.
  if(direction===1)await tx.run("INSERT INTO run_heat(run_id) VALUES(?)",[brief.id])
  else if(!await tx.run("DELETE FROM run_heat WHERE run_id=?",[brief.id]))return
  await changeDay(tx,service,dateOf(brief.testedAt),"personal",direction,Date.now())
}

export async function recordProbeHeat(tx:Executor,service:string,id:string,time:number){
  const [row]=await tx.rows("SELECT r.score FROM report_scores r JOIN model_checks c ON r.run_id=c.run_id WHERE c.run_id=? AND c.service_id=? AND c.origin='supplier' AND r.verdict='consistent'",[id,service])
  const score=Number(row?.score??0)
  await changeDay(tx,service,dateOf(time),"probe_score",score>=95?10:score>=90?5:0,Date.now())
}

export function addMonthly(months:HeatMonths,id:string,day:string,amount:number){
  const key=monthOf(day)
  const history=months.get(id)??new Map<number,number>()
  history.set(key,(history.get(key)??0)+amount)
  months.set(id,history)
}

export function settledHeat(history:Map<number,number>,today:string,detail?:HeatBreakdown){
  const current=monthOf(today)
  let balance=0
  const first=Math.min(current,...history.keys())
  for(let month=first;month<=current;month++){
    // Apply the higher tier only, before the new month's first activity.
    const deduction=balance>=100000?10000:balance>=10000?1000:0
    if(deduction&&detail)detail.daily(new Date(Date.UTC(Math.floor(month/12),month%12,1)).toISOString().slice(0,10),"monthly",-deduction)
    balance-=deduction
    balance+=history.get(month)??0
  }
  return Math.max(0,balance)
}

export async function heatBalances(tx:Executor,months:HeatMonths,now:number,detail?:HeatBreakdown){
  const today=dateOf(now)
  const scope=detail?" AND s.service_id=?":""
  const ids=detail?[detail.service]:[]
  const daily=await tx.rows<{service_id:string,day_label:string,ratings:number,personal:number,probe_score:number}>(
    "SELECT h.service_id,h.day_label,h.ratings,h.personal,h.probe_score FROM service_heat h JOIN services s ON s.service_id=h.service_id AND s.active=1 WHERE h.day_label<=?"+scope,[today,...ids])
  for(const row of daily){
    addMonthly(months,row.service_id,row.day_label,Number(row.ratings)+Number(row.personal)+Number(row.probe_score))
    if(detail)for(const key of ["ratings","personal","probe_score"] as const)detail.daily(row.day_label,key,Number(row[key]))
  }

  // Each group earns once per UTC+8 calendar day, including partial days. Merge its
  // model grants first, then count active groups only at changes and month boundaries.
  const grants=await tx.rows<{service_id:string,group_id:string,agreed_at:number,revoked_at:number|null}>(
    "SELECT c.service_id,c.group_id,c.agreed_at,c.revoked_at FROM supplier_consent c JOIN probe_schedule p ON p.grant_id=c.grant_id JOIN services s ON s.service_id=c.service_id AND s.active=1 WHERE p.source_name IN ('merchant','supplier') AND c.agreed_at IS NOT NULL AND c.agreed_at<=?"+scope+" ORDER BY c.service_id,c.agreed_at",[now,...ids])
  const events=new Map<string,Map<number,number>>()
  const groupEnds=new Map<string,number>()
  let site=""
  for(const grant of grants){
    const id=grant.service_id
    if(site!==id){
      groupEnds.clear()
      site=id
    }
    const start=Math.max(groupEnds.get(grant.group_id)??0,Date.parse(dateOf(Number(grant.agreed_at))))
    const finish=Math.min(now,grant.revoked_at===null?now:Number(grant.revoked_at)-1)
    const end=Date.parse(dateOf(finish))+dayMs
    if(start>=end||finish<grant.agreed_at)continue
    groupEnds.set(grant.group_id,end)
    const changes=events.get(id)??new Map<number,number>()
    changes.set(start,(changes.get(start)??0)+1)
    changes.set(end,(changes.get(end)??0)-1)
    events.set(id,changes)
  }
  for(const [id,changes] of events){
    let active=0,start=0
    for(const [end,delta] of [...changes].sort(([a],[b])=>a-b)){
      const dailyHeat=5*Math.min(active,5)
      while(dailyHeat&&start<end){
        const date=new Date(start)
        const next=Math.min(end,Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1))
        detail?.grants(start,next,dailyHeat)
        addMonthly(months,id,date.toISOString().slice(0,10),dailyHeat*((next-start)/dayMs))
        start=next
      }
      start=end
      active+=delta
    }
  }
  const balances=new Map<string,number>()
  for(const [id,history] of months)balances.set(id,settledHeat(history,today,detail))
  return balances
}
