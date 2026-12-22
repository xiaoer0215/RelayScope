import {parseFragment, type DefaultTreeAdapterMap} from "parse5"
import type {Commerce} from "../src/commerce.ts"
import {validRechargeRatio} from "../src/commerce.ts"
import type {SiteNotice} from "../src/community.ts"
import {announcementLength,announcementLimit,AppError} from "./validation.ts"
import {safeContent} from "./text.ts"

type Dict=Record<string,unknown>
const object=(value:unknown):Dict=>value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Dict:{}
const disabled=(v:unknown)=>v===false||v===0||v==="0"||v==="false"
const enabled=(v:unknown)=>v===true||v===1||v==="1"||v==="true"

export function publicPayload(body:unknown){
  const result=object(body)
  if(disabled(result.success)||result.error||result.code!==undefined&&!["0","200"].includes(String(result.code)))return
  return Object.hasOwn(result,"data")?result.data:body
}
export const publicSettings=(body:unknown)=>object(publicPayload(body))

function announcementTime(raw:unknown){
  if(typeof raw==="number"||typeof raw==="string"&&/^\d{10}(?:\d{3})?$/.test(raw)){
    const number=Number(raw)
    const ms=number<10000000000?number*1000:number
    if(Number.isSafeInteger(ms)&&ms>=Date.UTC(1970,0,2)&&ms<Date.UTC(2200,0))return ms
  }
  if(typeof raw!=="string"||!/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:?\d\d)?)?$/.test(raw))return
  const day=raw.slice(0,10)
  const midnight=Date.parse(day+"T00:00:00Z")
  if(!Number.isFinite(midnight)||new Date(midnight).toISOString().slice(0,10)!==day)return
  // Treat offset-free server timestamps as UTC rather than inheriting the host timezone.
  const ms=raw.length===10?midnight:Date.parse(raw.replace(" ","T")+(/(?:Z|[+-]\d\d:?\d\d)$/.test(raw)?"":"Z"))
  if(Number.isFinite(ms))return ms
}

// The directory publishes text, never third-party markup, images or scripts.
function noticeText(raw:unknown){
  if(typeof raw!=="string"||raw.length>65536)return ""
  let text=raw
  if(/<\/?[a-z]|&(?:\w+|#\d+);/i.test(raw)){
    const parts:string[]=[]
    const nodes:(DefaultTreeAdapterMap["childNode"]|string)[]=[...parseFragment(raw).childNodes].reverse()
    while(nodes.length){
      const node=nodes.pop()!
      if(typeof node==="string"){parts.push(node);continue}
      if("value" in node){parts.push(node.value);continue}
      if(!("tagName" in node)||["script","style","template","noscript","iframe","object","svg","math"].includes(node.tagName))continue
      if(["br","div","p","li","h1","h2","h3","h4","section","blockquote","tr"].includes(node.tagName))nodes.push("\n")
      for(let i=node.childNodes.length-1;i>=0;i--)nodes.push(node.childNodes[i])
    }
    text=parts.join("")
  }
  return text.replace(/\r\n?/g,"\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g," ")
    .replace(/[ \t]+/g," ").replace(/ *\n */g,"\n").replace(/\n{3,}/g,"\n\n").trim()
}

export function privateNotices(settings:Dict){
  return disabled(settings.announcements_enabled)||disabled(settings.announcement_enabled)||requiresNoticeLogin(settings)
}

function requiresNoticeLogin(settings:Dict){
  return ["announcements_require_auth","announcement_require_auth","announcements_require_login","announcement_require_login"].some(key=>enabled(settings[key]))
}

export function deniedNotices(body:unknown){
  const result=object(body)
  const payload=object(result.data)
  return [401,403].includes(Number(result.code??result.status))||[result,payload].some(row=>
    requiresNoticeLogin(row)||["require_auth","requires_auth","require_login","requires_login"].some(key=>enabled(row[key])))
}

function unpublished(row:Dict,now:number){
  if(["enabled","is_active","is_published","published","visible","is_public"].some(key=>disabled(row[key])))return true
  if(["require_auth","requires_auth","require_login","requires_login","private","is_private","is_draft"].some(key=>enabled(row[key])))return true
  if(["private","authenticated","members","internal"].includes(String(row.visibility).toLowerCase()))return true
  if(["draft","hidden","private","archived","deleted","disabled","inactive","expired","pending","unpublished"].includes(String(row.status).toLowerCase()))return true
  const start=announcementTime(row.starts_at??row.start_time??row.startAt)
  const end=announcementTime(row.ends_at??row.end_time??row.endAt??row.expires_at)
  return start!==undefined&&start>now||end!==undefined&&end<=now
}

// Bound the archive independently of the much smaller shared service/application
// records. Never cut a message in the middle to fit the profile preview.
export function announcementFeed(status:Dict,config:Dict,notice:unknown,now=Date.now()){
  const entries=new Map<string,SiteNotice>()
  let remaining=2*1024*1024,visited=0
  function add(raw:unknown,depth=0){
    if(depth>5||visited++>=5000||entries.size>=1000||remaining<1)return
    if(Array.isArray(raw)){
      for(const item of raw){if(visited>=5000||entries.size>=1000)break;add(item,depth+1)}
      return
    }
    const row=object(raw)
    if(unpublished(row,now))return
    const collection=row.items??row.list??row.rows??row.records??row.announcements??row.notices
    if(collection!==undefined){add(collection,depth+1);return}
    const body=noticeText(typeof raw==="string"?raw:row.content??row.notice??row.message??row.body??row.text)
    const title=noticeText(row.title??row.subject??row.extra).slice(0,160)
    const text=title&&body&&title!==body?title+" · "+body:body||title
    if(!text||text.length>announcementLength)return
    const publishedAt=[row.publishDate,row.publish_date,row.published_at,row.publishedAt,row.publish_time,row.publishTime,row.starts_at,row.release_time,row.created_at,row.createdAt]
      .map(announcementTime).find(t=>t!==undefined)
    if(publishedAt!==undefined&&publishedAt>now)return
    const existing=entries.get(text)
    if(existing){
      if(publishedAt!==undefined&&publishedAt>(existing.publishedAt??0))existing.publishedAt=publishedAt
      return
    }
    const entry:SiteNotice=publishedAt===undefined?{text}:{text,publishedAt}
    const bytes=Buffer.byteLength(JSON.stringify(entry))+1
    if(bytes>remaining)return
    try{safeContent(text)}catch(error){if(error instanceof AppError)return;throw error}
    remaining-=bytes
    entries.set(text,entry)
  }
  if(!privateNotices(status)){
    add(status.announcements)
    if(!entries.size)add(status.announcements_zh_tw)
    if(!entries.size)add(status.announcements_en)
  }
  if(!disabled(status.top_notice_enabled))add(status.top_notice_items)
  if(!privateNotices(config)){
    add(config.announcements)
    add(config.announcement)
    add(config.announcement_content)
  }
  for(const item of [status.notice,status.system_notice,config.site_notice,config.notice,config.system_notice])add(item)
  const payload=publicPayload(notice)
  if(!privateNotices(config)&&!privateNotices(status)&&!deniedNotices(notice)&&!(payload===notice&&typeof object(notice).message==="string"&&!object(notice).content&&!object(notice).title))add(payload)
  return [...entries.values()].sort((a,b)=>(b.publishedAt??0)-(a.publishedAt??0))
}

// An empty, successfully read feed withdraws older announcements. Missing
// endpoints and a failed page are not a new snapshot of the archive.
export function announcementSnapshot(status:Dict,config:Dict,notice:unknown){
  if(notice===null)return
  const feed=announcementFeed(status,config,notice)
  if(feed.length||privateNotices(status)||privateNotices(config))return feed
  const payload=publicPayload(notice)
  if(typeof payload==="string"||Array.isArray(payload))return feed
  for(const row of [status,config,object(payload)]){
    if(["items","list","rows","records","announcements","notices","top_notice_items"].some(key=>Array.isArray(row[key])))return feed
    if(["announcement","announcement_content","site_notice","notice","system_notice"].some(key=>typeof row[key]==="string"))return feed
  }
}

export type NoticeIssue="restricted"|"incomplete"
// An access change withdraws the old archive. An interrupted read keeps it.
// A separately public site notice can still be shown in either case.
export function noticeArchive(status:Dict,config:Dict,notice:unknown):{archive?:SiteNotice[],noticeIssue?:NoticeIssue}{
  if(requiresNoticeLogin(config)||requiresNoticeLogin(status)||deniedNotices(notice))
    return {archive:announcementFeed(status,config,undefined),noticeIssue:"restricted"}
  if(privateNotices(config)||privateNotices(status))return {archive:announcementFeed(status,config,undefined)}
  if(notice===null||notice!==undefined&&publicPayload(notice)===undefined){
    // New API can publish the full dated list in /api/status even if its
    // separate notice endpoint is unavailable. A failed read cannot withdraw it.
    const published=announcementFeed(status,config,undefined)
    return {archive:published.length?published:undefined,noticeIssue:"incomplete"}
  }
  return {archive:announcementSnapshot(status,config,notice)}
}

export function previewNotices(entries:SiteNotice[]){
  let remaining=32000
  const result:SiteNotice[]=[]
  for(const entry of entries){
    if(result.length>=announcementLimit)break
    const bytes=Buffer.byteLength(JSON.stringify(entry))+1
    if(bytes>remaining)continue
    result.push(entry)
    remaining-=bytes
  }
  return result
}

export function publicAnnouncements(status:Dict,config:Dict,notice:unknown){
  return announcementFeed(status,config,notice).map(entry=>entry.text)
}

// Only explicit payment configuration counts. OAuth providers, sale prices,
// exchange rates and incidental words in free text are not accepted methods.
type Method=Commerce["methods"][number]
const aliases:Record<string,Method>={
  alipay:"alipay",支付宝:"alipay",支付宝支付:"alipay",wechat:"wechat",wxpay:"wechat",wx:"wechat",
  weixin:"wechat",wechatpay:"wechat",weixinpay:"wechat",微信:"wechat",微信支付:"wechat",
  googlepay:"google_pay",applepay:"apple_pay",stripe:"stripe",card:"card",creditcard:"card",
  debitcard:"card",visa:"card",mastercard:"card",银行卡:"card",信用卡:"card",paypal:"paypal",
  transfer:"transfer",banktransfer:"transfer",银行转账:"transfer",crypto:"crypto",cryptocurrency:"crypto",虚拟币:"crypto",
  usdt:"usdt",usdttrc20:"usdt",usdterc20:"usdt",tether:"usdt",voucher:"voucher",兑换码:"voucher"
}
function methodName(raw:unknown){
  if(typeof raw!=="string")return
  const key=raw.toLowerCase().replace(/[\s_-]/g,"")
  if(Object.hasOwn(aliases,key))return aliases[key]
}
export function publicPaymentMethods(...sources:unknown[]):Commerce["methods"]|undefined{
  const found=new Set<Method>()
  let declared=false
  function add(value:unknown,depth=0){
    if(depth>4||value===null||value===undefined)return
    if(Array.isArray(value)){
      if(!value.length)declared=true
      for(const item of value.slice(0,100))add(item,depth+1)
      return
    }
    if(typeof value==="string"){
      if(value.length>8192)return
      if(/^\s*[[{]/.test(value)){
        try{add(JSON.parse(value),depth+1)}catch(error){if(!(error instanceof SyntaxError))throw error}
        return
      }
      for(const token of value.split(/[,，|/;；]/)){
        const method=methodName(token)
        if(method)found.add(method)
      }
      return
    }
    const row=object(value)
    if(disabled(row.enabled)||disabled(row.active)||disabled(row.is_enabled)||disabled(row.is_active)||row.disabled===true||["disabled","inactive"].includes(String(row.status))){declared=true;return}
    const method=methodName(row.type)??methodName(row.method)??methodName(row.code)??methodName(row.name)??methodName(row.id)
    if(method)found.add(method)
    for(const [key,item] of Object.entries(row).slice(0,100)){
      const keyName=methodName(key)
      if(keyName){
        const state=object(item).enabled??item
        if(enabled(state))found.add(keyName)
        else if(disabled(state))declared=true
      }else if(["methods","channels","payment_methods","pay_methods","enabled_methods"].includes(key))add(item,depth+1)
    }
  }
  for(const source of sources){
    const row=object(source)
    if(disabled(row.payment_enabled)||disabled(row.payments_enabled)||disabled(row.payment_methods_enabled)){declared=true;continue}
    for(const key of ["pay_methods","payMethods","payment_methods","paymentMethods","payment_channels","paymentChannels","enabled_payment_methods","supported_payment_methods","payment_methods_enabled","payments","payment"]){
      add(row[key])
    }
    for(const [key,value] of Object.entries(row)){
      const name=key.match(/^enable_(\w+)_topup$/)?.[1]??key.match(/^(\w+)_(?:pay|payment|topup)_enabled$/)?.[1]
      const method=methodName(name)
      if(method&&enabled(value))found.add(method)
      else if(method&&disabled(value))declared=true
    }
  }
  return found.size||declared?[...found]:undefined
}

// New API's price is CNY paid per USD of credit, not a display / FX rate.
export function publicRechargeRatio(body:unknown){
  const status=object(publicPayload(body))
  if(!status.system_name&&!status.quota_display_type)return
  const raw=status.price
  const value=typeof raw==="string"&&/^\d{1,6}(?:\.\d{1,12})?$/.test(raw)?Number(raw):raw
  return validRechargeRatio(value)?value:undefined
}
