import type {Protocol} from "./data.ts"
import {baseAddress} from "./endpoint.ts"

export const catalogIntervals=[1,6,12,24] as const
export type CustomCatalogFeed={method:"GET"|"POST",listPath:string,idPath:string}
// PiCode exposes a public pricing catalogue behind a lightweight request
// signature.  Keep it as an explicit feed kind so operators do not have to
// recreate the signing scheme with arbitrary headers.
export type PicodePricingFeed={kind:"picode-pricing"}
export type CatalogFeed=CustomCatalogFeed|PicodePricingFeed
export type ApiCatalogSettings={
  address:string,protocol:Protocol,groupIds:string[],intervalHours:typeof catalogIntervals[number],feed?:CatalogFeed
}
export type CatalogResult={outcome:"ok",models:number,known:number,added:number,limited:boolean}|
  {outcome:"failed",reason:string,upstreamStatus?:number}
export type CatalogStatus=ApiCatalogSettings&{
  hasToken:boolean,lastRun:number|null,nextRun:number,running:boolean,result:CatalogResult|null
}

// A custom feed uses the exact path supplied by the operator. No query,
// credentials, redirects, alternative origins or API inference paths.
export function catalogAddress(address:string,protocol:Protocol,custom:boolean){
  const raw=address.trim()
  if(!/^https:\/\//i.test(raw))return
  if(!custom)return baseAddress(raw,protocol)
  if(!baseAddress(raw,"openai")&&!baseAddress(raw,protocol))return
  const url=new URL(raw)
  if(url.pathname!=="/")return url.href
}

export function validCatalogPath(path:string){
  return !path||path.length<=120&&path.split(".").length<=6&&path.split(".").every(key=>
    /^[a-zA-Z0-9_-]+$/.test(key)&&!["__proto__","prototype","constructor"].includes(key))
}

export function addCatalogModels(existing:string[],ids:string[]){
  const all=new Set([...existing,...ids])
  return {modelIds:[...all].slice(0,80),limited:all.size>80}
}
