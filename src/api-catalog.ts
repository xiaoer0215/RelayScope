import type {Protocol} from "./data.ts"
import {baseAddress} from "./endpoint.ts"

export const catalogIntervals=[1,6,12,24] as const
export type CustomCatalogFeed={method:"GET"|"POST",listPath:string,idPath:string}
export type CatalogSignature={algorithm:"md5",timestampHeader:string,signatureHeader:string,suffix:string}
export type VendorCatalogGroup={groupId:string,name:string,protocol:Protocol}
// An automatic feed learns the request method and JSON field paths from the
// endpoint response. Empty paths are used only for the first read. The
// detected paths are returned and persisted after a successful preview.
// Keep the signature field readable for settings saved by v0.0.19.
export type AutoCatalogFeed={kind:"auto",method:"auto"|"GET"|"POST",listPath:string,idPath:string,
  allowPublicSignature?:boolean,groupByVendor?:boolean,vendorGroups?:VendorCatalogGroup[],signature?:CatalogSignature}
export type CatalogFeed=CustomCatalogFeed|AutoCatalogFeed
export function shouldGroupCatalogByVendor(feed?:CatalogFeed){
  return !!feed&&"kind" in feed&&feed.kind==="auto"
}
export type ApiCatalogSettings={
  address:string,protocol:Protocol,groupIds:string[],intervalHours:typeof catalogIntervals[number],feed?:CatalogFeed
}
export type CatalogResult={outcome:"ok",models:number,known:number,added:number,limited:boolean}|
  {outcome:"failed",reason:string,upstreamStatus?:number}
export type CatalogStatus=ApiCatalogSettings&{
  hasToken:boolean,lastRun:number|null,nextRun:number,running:boolean,result:CatalogResult|null
}

// A feed uses the exact HTTPS path supplied by the operator. No query,
// credentials, redirects, alternative origins or API inference paths.
export function catalogAddress(address:string,protocol:Protocol,custom:boolean){
  const raw=address.trim()
  if(!/^https:\/\//i.test(raw))return
  if(!custom)return baseAddress(raw,protocol)
  if(!baseAddress(raw,"openai")&&!baseAddress(raw,protocol))return
  const url=new URL(raw)
  if(url.username||url.password||url.port||url.search||url.hash||url.pathname.length>180)return
  if(!/^\/(?:[a-zA-Z0-9_.~-]+\/)*[a-zA-Z0-9_.~-]*$/.test(url.pathname))return
  return url.href
}

export function validCatalogPath(path:string){
  return !path||path.length<=120&&path.split(".").length<=6&&path.split(".").every(key=>
    /^[a-zA-Z0-9_-]+$/.test(key)&&!["__proto__","prototype","constructor"].includes(key))
}

export function addCatalogModels(existing:string[],ids:string[]){
  const all=new Set([...existing,...ids])
  return {modelIds:[...all].slice(0,80),limited:all.size>80}
}
