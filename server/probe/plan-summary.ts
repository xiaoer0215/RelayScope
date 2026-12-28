import {claudeRules} from "../../src/chanshui-claude.ts"
import type {Model} from "../../src/data.ts"
import {detectorsFor,defaultNumericPlan,extensionLimit,recoveryLimit,requestCounts} from "../../src/detection.ts"
import type {HomePlan,PublicPlan} from "../../src/endpoint.ts"
import {numericCoverage} from "../../src/fingerprint-types.ts"
import type {Suite} from "../../src/verification.ts"
import type {Executor} from "../database.ts"
import {activeBank} from "../fingerprint/repository.ts"
import type {FingerprintBank} from "../fingerprint/schema.ts"
import {getModels} from "../repository.ts"
import {getSuites,suiteUsageReference} from "../suites.ts"

export function planSummary(s:Suite,model:Model,bank:FingerprintBank):PublicPlan{
  const detectors=detectorsFor(s),config={...defaultNumericPlan,...s.numeric}
  const on=(id:string)=>detectors.find(item=>item.id===id)!
  const {references,covered}=numericCoverage(bank.numeric.models,[model.alias,...s.aliases??[]],s.numeric)
  const counts=requestCounts(s,{dynamicTasks:4}),numeric=counts.numeric,comparisons=counts.comparisons
  return {channel:s.channel,usageReference:suiteUsageReference(s,model.alias),model:s.model,brand:model.brand,vendor:model.vendor,name:model.name,alias:model.alias,
    claudeChecks:claudeRules(model.alias,s.adapter)?s.claudeChecks!==false:undefined,
    number:s.number,enabled:s.enabled,adapter:s.adapter,taskEngine:s.taskEngine,taskCount:counts.tasks,
    ready:!!s.baseline&&comparisons>=6||numeric>=config.minimumSamples&&references.length>0,comparisonCount:comparisons,aliases:s.aliases??[],detectors,
    tokenizerRequests:requestCounts(s,{tokenizerProbes:bank.tokenizer?.probes.length}).tokenizer,
    fullRequests:counts.total,quickRequests:on("ability").enabled?Math.max(1,Math.min(3,on("ability").requestBudget)):1,
    numeric:{behavior:config.behavior!==false,samples:numeric,minimumSamples:config.minimumSamples,extensionBudget:covered?extensionLimit(config,numeric):0,recoveryBudget:covered?recoveryLimit(config,numeric):0,
      referenceIds:references,ready:numeric>=config.minimumSamples&&covered,bankId:bank.id,bankLabel:bank.label,modelCount:bank.numeric.models.length}}
}

// Fast verification skips baseline comparisons. Only the active numeric
// reference bank can make a model eligible for this entry point.
export async function homePlans(tx:Executor,ids?:string[]):Promise<HomePlan[]>{
  if(ids&&!ids.length)return []
  const catalog=await getModels(tx,ids)
  const byId=new Map(catalog.map(model=>[model.id,model]))
  const models=ids?ids.flatMap(id=>byId.get(id)??[]):catalog
  if(!models.length)return []
  const suites=await getSuites(tx,models)
  const bank=await activeBank(tx)
  const plans:HomePlan[]=[]
  for(const suite of suites){
    const model=byId.get(suite.model)
    if(!model||!suite.enabled)continue
    const plan=planSummary(suite,model,bank)
    if(!plan.numeric?.ready)continue
    const {samples,extensionBudget,recoveryBudget,behavior,bankId}=plan.numeric
    plans.push({model:model.id,alias:model.alias,name:model.name,brand:model.brand,number:suite.number,
      channel:plan.channel,tokenizerRequests:plan.tokenizerRequests,numeric:{samples,extensionBudget,recoveryBudget,behavior,bankId}})
  }
  return plans
}
