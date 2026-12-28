import {bareModel,modelFamily} from "./chanshui-family.ts"
import {siteHost} from "./ownership-host.ts"
import {preferredProtocol,protocols,type Protocol} from "./data.ts"
export {preferredProtocol} from "./data.ts"

export function sameAccess(access:string,base:string,protocol:Protocol){
  const registered=baseAddress(access,protocol)
  if(!registered)return false
  const first=new URL(registered),second=new URL(base)
  return first.pathname===second.pathname&&siteHost(first.hostname)===siteHost(second.hostname)
}

// Only the public HTTPS base and a path prefix may be supplied. Transport and API paths are controlled here.
export function baseAddress(raw:string,protocol:Protocol){
  const input=raw.trim()
  if(!input||input.length>280||/[\s\\@?#%]/.test(input)||input.includes(".."))return
  let url:URL
  try{url=new URL(input.includes("://")?input:"https://"+input)}catch{return}
  if(url.protocol!=="https:"||url.port||url.username||url.password||url.hostname.length>180||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname)||
    /(?:^|\.)(localhost|internal|intranet|local|lan|onion|home|arpa|invalid)$/.test(url.hostname))return
  let prefix=url.pathname.replace(/\/+$/,"")
  if(!/^(\/[a-zA-Z0-9_-][a-zA-Z0-9_.~-]{0,62}){0,8}$/.test(prefix))return
  if(prefix.endsWith("/v1/models"))prefix=prefix.slice(0,-10)
  const known=Object.entries(protocols).find(([,p])=>prefix.endsWith(p.endpoint))
  if(known&&known[0]!==protocol)return
  if(known)prefix=prefix.slice(0,-known[1].endpoint.length)
  else prefix=prefix.replace(/\/v1(?:beta)?$/,"")
  return url.origin+prefix
}
function explicitProtocol(raw:string):Protocol|undefined{
  const path=raw.trim().replace(/\/+$/,"").toLowerCase()
  if(path.endsWith("/v1/responses"))return "responses"
  if(path.endsWith("/v1/messages"))return "anthropic"
  if(path.endsWith("/v1/chat/completions"))return "openai"
  if(path.endsWith("/v1beta")||path.endsWith("/v1beta/models"))return "google"
  const host=path.replace(/^https?:\/\//,"").split("/")[0]
  if(host==="api.anthropic.com")return "anthropic"
  if(host==="generativelanguage.googleapis.com")return "google"
}
export function inferProtocol(raw:string,preferred?:Protocol):Protocol{
  return explicitProtocol(raw)??preferred??"openai"
}
const endpointNames=new Map<string,Protocol>([
  ["openai","openai"],["chat","openai"],["chat-completions","openai"],["/v1/chat/completions","openai"],
  ["openai-response","responses"],["openai-responses","responses"],["responses","responses"],["/v1/responses","responses"],
  ["anthropic","anthropic"],["claude","anthropic"],["messages","anthropic"],["/v1/messages","anthropic"],
  ["gemini","google"],["google","google"],["/v1beta/models","google"]
])
export function protocolOf(value:unknown){
  return typeof value==="string"?endpointNames.get(value.trim().toLowerCase()):undefined
}
export type ProtocolSelection={protocol:Protocol,source:"address"|"catalog"|"model"|"group"|"default",fallback?:Protocol}
export type ProtocolDecision=Pick<ProtocolSelection,"source">&{first:Protocol,rejectedStatus?:number}
export const protocolSources:Record<ProtocolSelection["source"],string>={
  address:"按接口地址",catalog:"按模型列表声明",model:"按模型识别",group:"按接入分组",default:"通用兼容协议"
}
// Catalog values are hints from the gateway. They can only choose among fixed paths on the same origin.
export function selectProtocol(address:string,alias:string,brand?:string,declared:Protocol[]=[],group?:Protocol):ProtocolSelection{
  const explicit=explicitProtocol(address)
  if(explicit)return {protocol:explicit,source:"address"}
  const family=brand==="anthropic"?"claude":brand==="google"?"gemini":brand&&brand!=="other"?brand:inferBrand(alias)
  const special=family==="openai"&&(/(?:^|[-.])codex(?:[-.]|$)|-pro(?:-|$)|^gpt-(?:[6-9]|\d{2})(?:[-.]|$)/.test(bareModel(alias))||group==="responses")
  const allowed=[...new Set(declared.filter(value=>Object.hasOwn(protocols,value)))]
  // A published GPT Chat route can also be listed as Responses by the
  // gateway. Keep the chosen route unless the token excludes it.
  const native=special&&!(group==="openai"&&allowed.includes("openai"))?"responses":preferredProtocol(family)
  if(allowed.length){
    const protocol=allowed.includes(native)?native:group&&allowed.includes(group)?group:allowed[0]
    const fallback=protocol!=="openai"&&allowed.includes("openai")?"openai":undefined
    return {protocol,source:"catalog",fallback}
  }
  if(family==="other")return {protocol:group??"openai",source:group?"group":"default"}
  const official=address.toLowerCase().trim().replace(/^https?:\/\//,"").split("/")[0]==="api.openai.com"
  return {protocol:native,source:"model",fallback:native==="openai"||official?undefined:"openai"}
}
export function testSize(full:boolean,baseCount:number,pairs:number){
  const tasks=full?baseCount+4:3
  const repeats=full?2:0
  return {tasks,repeats,total:tasks+repeats+(full?pairs*3:0)}
}
export function protocolPath(protocol:Protocol,alias?:string){
  const path=protocols[protocol].endpoint
  if(protocol!=="google")return path
  return path+"/"+(alias?encodeURIComponent(alias):"{model}")+":streamGenerateContent?alt=sse"
}
export function requestDestination(base:string,protocol:Protocol,alias:string){
  return base+protocolPath(protocol,alias)
}
export const aliasPattern=/^(?:\[[A-Za-z0-9._-]{1,32}\]){0,3}[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*){0,2}$/
export function inferBrand(id:string){
  const family=modelFamily(id)
  if(family==="gpt")return "openai"
  if(family==="glm")return "zhipu"
  return family||(/^(?:.*\/)?mistral/i.test(id)?"mistral":"other")
}
export type DetectorPlan={id:string,label:string,category:string,enabled:boolean,order:number,timeoutMs:number,requestBudget:number,passThreshold:number,warningThreshold:number}
export type PublicPlan={claudeChecks?:boolean,taskEngine?:"chanshui"|"custom",channel?:import("./chanshui-score.ts").ChannelPlan,usageReference?:import("./chanshui-claude.ts").ClaudeUsageReference|null,model:string,brand:string,vendor:string,name:string,alias:string,number:number,enabled:boolean,adapter:string,ready:boolean,taskCount:number,comparisonCount:number,aliases:string[],detectors:DetectorPlan[],tokenizerRequests?:number,fullRequests?:number,quickRequests?:number,numeric?:{behavior?:boolean,samples:number,minimumSamples:number,extensionBudget?:number,recoveryBudget?:number,referenceIds:string[],ready:boolean,bankId:string,bankLabel:string,modelCount:number}}
export type HomePlan=Pick<PublicPlan,"model"|"name"|"alias"|"brand"|"number"|"channel"|"tokenizerRequests">&{
  popular?:boolean
  numeric:Pick<NonNullable<PublicPlan["numeric"]>,"samples"|"extensionBudget"|"recoveryBudget"|"behavior"|"bankId">
}
export type TestKind="full"|"quick"
export type PlanCatalog={
  optionsVersion?:number
  plans:PublicPlan[]
  fallback:PublicPlan
  references:(import("./fingerprint-types.ts").ReferenceLibrary["references"][number]&{aliases?:string[]})[]
}
export type ProgressStatus="queued"|"running"|"completed"|"failed"|"cancelled"
export type DetectorProgress={id:string,label:string,status:"waiting"|"running"|"passed"|"warning"|"failed"|"skipped"|"insufficient",completed:number,total:number,summary?:string,startedAt?:number,finishedAt?:number,
  tokenChecks?:{matched:number,compared:number,missing:number},extraTokens?:number,maximum?:number,minimum?:number,valid?:number,targetWeight?:number,topWeight?:number,stopWeight?:number,bridge?:import("./verification.ts").BridgeResult}
export type VerificationProgress={status:ProgressStatus,percent:number,completed:number,total:number,maximum?:number,currentDetector?:string,currentLabel?:string,protocol?:Protocol,detectors:DetectorProgress[],tasks?:DetectorProgress[],requestCount:number,requestTotal:number,startedAt:number,finishedAt?:number}

export type VerificationJob={id:string,progress:VerificationProgress,reportId?:string,error?:string}
export function progressSections(progress:Pick<VerificationProgress,"detectors"|"tasks">){
  return progress.detectors.flatMap(row=>{
    if(row.status==="skipped"&&!row.completed)return []
    if(row.id==="ability"&&progress.tasks?.length)return progress.tasks
    if(row.id==="identity")return [{...row,label:"API 型号标识"}]
    return ["access","usage","stream","protocol"].includes(row.id)?[]:[row]
  })
}
