export const languages={
  "zh-CN":"简体中文","zh-TW":"繁體中文","en":"English","ru":"Русский","vi":"Tiếng Việt",
  "fr":"Français","ja":"日本語","hi":"हिन्दी","de":"Deutsch","en-CA":"English (Canada)",
  "fr-CA":"Français (Canada)","ar":"العربية"
}
export type Language=keyof typeof languages
export const defaultLanguage:Language="zh-CN"
export const isLanguage=(lang:string):lang is Language=>Object.hasOwn(languages,lang)
export const rulePages={
  rules:"规则",about:"评测方法",heat:"热度规则",positions:"排名与广告",feedback:"评价与申诉",certification:"收录与认证",terms:"用户协议",privacy:"隐私政策"
} as const
export const publicPages={
  home:"首页",providers:"服务商库",models:"模型库",ranking:"排行榜",verify:"模型验真",status:"可用性",
  reports:"检测报告",announcements:"公告",offers:"免费福利",guide:"接入指南",...rulePages,submit:"提交收录"
}
export type SiteAddress={id:string,domain:string}
export const privatePages={
  account:"用户中心",login:"登录",register:"注册",saved:"我的收藏",ops:"管理工作台",supplier:"供应商授权",
  report:"单次检测报告",check:"验真报告"
}
export const domainPart=(domain:string)=>domain.toLowerCase().replace(/^www\./,"")
export const siteRoute=(site:SiteAddress)=>"site/"+site.id+"/"+domainPart(site.domain)
export function publicPath(path:string,lang:Language=defaultLanguage){
  const prefix=lang===defaultLanguage?"":"/"+lang
  return prefix+"/"+path.replace(/^\/+/,"")
}
export function pathParts(path:string){
  const items=path.replace(/^\/+|\/+$/g,"").split("/")
  const first=items[0]
  const lang=isLanguage(first)?first:defaultLanguage
  if(isLanguage(first))items.shift()
  return {lang,path:items.join("/")}
}
export type ReviewLocation={review:string,reply:string,reviewsPage:number}
const reviewId=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export function reviewLocation(query:URLSearchParams,active:boolean):ReviewLocation{
  const id=(key:string)=>{
    const value=query.get(key)??""
    return active&&reviewId.test(value)?value.toLowerCase():""
  }
  const review=id("review")
  const page=query.get("reviewsPage")??""
  return {review,reply:review?id("reply"):"",reviewsPage:active&&!review&&/^[1-9]\d{0,5}$/.test(page)?Number(page):0}
}
export function writeReviewLocation(params:URLSearchParams,location:ReviewLocation){
  if(location.review){
    params.set("review",location.review)
    if(location.reply)params.set("reply",location.reply)
  }else if(location.reviewsPage>0)params.set("reviewsPage",String(location.reviewsPage))
}

export function redirectParams(query:URLSearchParams,detail:boolean){
  const next=new URLSearchParams()
  const fields=detail?["group","groupsPage","probe","period","target","section","hour","sample"]:["q","page","topic","family","variant","protocol","order","sort","target","size"]
  for(const key of fields){
    const value=query.get(key)?.trim()
    if(value&&value.length<=80)next.set(key,value)
  }
  if(detail){
    const section=new Map([["pricing","groups"],["history","groups"],["about","performance"],["feedback","reviews"]]).get(query.get("tab")??"")
    if(section&&!next.has("section"))next.set("section",section)
    writeReviewLocation(next,reviewLocation(query,next.get("section")==="reviews"))
  }else{
    if(query.get("sort")==="latest"||query.get("view")==="latest"){next.delete("sort");next.set("order","newest")}
    const keyword=query.get("keyword")||query.get("search")
    if(keyword&&!next.has("q"))next.set("q",keyword.trim().slice(0,70))
  }
  return next.size?"?"+next.toString():""
}
