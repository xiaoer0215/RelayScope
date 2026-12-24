import type {Executor} from "./database.ts"
import type {CheckBrief,DisplayVerdict} from "../src/verification.ts"

// Use only fixed internal aliases. Apply the same decision before pagination and
// when projecting a short display label. Signed verdicts and evidence stay intact.
export function outcomeSql(tx:Executor,source:"personal"|"platform",alias:"p"|"c"){
  const mysql=tx.driver==="mysql",personal=source==="personal"
  const payload=alias+(personal?".report":".evidence")
  const extract=(field:string,path:string)=>"JSON_EXTRACT("+field+",'$."+path+"')"
  const scalar=(field:string,path:string)=>mysql?"JSON_UNQUOTE("+extract(field,path)+")":extract(field,path)
  const prop=(key:string)=>scalar(payload,(personal?"evidence.":"")+key)
  const numeric=(field:string)=>(personal?"evidence.":"")+"numeric."+field
  const number=(field:string)=>"("+scalar(payload,numeric(field))+"+0)"
  const type=(field:string)=>mysql?"JSON_TYPE("+extract(payload,numeric(field))+")":"JSON_TYPE("+payload+",'$."+numeric(field)+"')"
  const length=(field:string)=>(mysql?"JSON_LENGTH(":"JSON_ARRAY_LENGTH(")+payload+",'$."+numeric(field)+"')"
  // Older summaries can say "full" even if the saved evidence is a quick run.
  const quick=prop("kind")+"='quick'"+(personal?" OR "+scalar(alias+".brief","kind")+"='quick'":"")
  const verdict=personal?scalar(alias+".brief","verdict"):"r.verdict"
  const ability=personal?scalar(payload,"details.abilityOnly"):scalar("r.assessment","abilityOnly")
  const numericTypes=mysql?"('INTEGER','DOUBLE','DECIMAL')":"('integer','real')"
  const questionable=[
    verdict+"<>'conflict'",prop("partial")+" IS NULL",
    "COALESCE(CAST("+ability+" AS CHAR),'0') IN ('0','false')",
    type("claimedReferences")+"="+(mysql?"'ARRAY'":"'array'"),length("claimedReferences")+">0",
    type("targetWeight")+" IN "+numericTypes,number("targetWeight")+" BETWEEN 0 AND 0.5",
    type("usedSamples")+" IN "+numericTypes,number("usedSamples")+">=3",
    number("usedSamples")+">=COALESCE("+number("minimumSamples")+",3)",
    "COALESCE("+length("replay")+",0)=0"
  ]
  return "(CASE WHEN "+quick+" THEN 'quick' WHEN "+questionable.join(" AND ")+" THEN 'questionable' ELSE "+verdict+" END)"
}

type Summary={id:string,verdict?:string,kind?:CheckBrief["kind"],scoreKind?:CheckBrief["scoreKind"],outcome?:DisplayVerdict}
export async function projectOutcomes(tx:Executor,rows:Summary[],source:"personal"|"platform"){
  const visible=rows.filter(row=>row.verdict)
  if(!visible.length)return
  const platform=source==="platform"
  const from=platform?"model_checks c JOIN report_scores r ON r.run_id=c.run_id":"private_runs p"
  const alias=platform?"c":"p"
  const select="SELECT "+alias+".run_id AS id,"+outcomeSql(tx,source,alias)+" AS outcome FROM "+from
  for(let start=0;start<visible.length;start+=200){
    const page=visible.slice(start,start+200)
    const records=await tx.rows<{id:string,outcome:DisplayVerdict}>(select+" WHERE "+alias+".run_id IN ("+page.map(()=>"?").join(",")+")",page.map(row=>row.id))
    const outcomes=new Map(records.map(row=>[row.id,row.outcome]))
    for(const row of page){
      const outcome=outcomes.get(row.id)
      if(outcome==="quick"){
        row.kind="quick"
        row.scoreKind="ability"
      }
      if(outcome==="questionable"||outcome==="quick")row.outcome=outcome
    }
  }
}
