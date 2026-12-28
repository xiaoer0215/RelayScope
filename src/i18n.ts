import i18next from "i18next"
import {initReactI18next} from "react-i18next"
import {defaultLanguage,isLanguage,pathParts,publicPath,type Language} from "./public-paths.ts"
import {defaultBranding,settings} from "./config.ts"

declare const LOCALE_VERSIONS:Record<Language,string>
export const language=typeof location==="undefined"?defaultLanguage:pathParts(location.pathname).lang
let defaultDictionary:Record<string,string>={}
let keys=new Map<string,string>()
const storageKey="relayscope.locale"
export function languageHref(lang:Language){
  return publicPath(pathParts(location.pathname).path,lang)+location.search+location.hash
}
export function rememberLanguage(lang:Language){
  try{localStorage.setItem(storageKey,lang)}catch{/* URL selection still works in private mode. */}
}
export async function initializeLanguage(){
  let preferred=""
  try{preferred=localStorage.getItem(storageKey)??""}catch{/* Storage can be unavailable. */}
  if(location.pathname==="/"&&isLanguage(preferred)&&preferred!==defaultLanguage){
    location.replace(languageHref(preferred))
    return false
  }
  const loadDictionary=async(code:Language)=>{
    const version=typeof LOCALE_VERSIONS==="undefined"?"":"?v="+LOCALE_VERSIONS[code]
    const result=await fetch("/locales/"+code+".json"+version,{signal:AbortSignal.timeout(10000)})
    if(!result.ok)throw new Error("Locale "+result.status)
    return await result.json() as Record<string,string>
  }
  const [base,selected]=await Promise.all([
    loadDictionary(defaultLanguage),language===defaultLanguage?undefined:loadDictionary(language)
  ])
  defaultDictionary=base
  keys=new Map(Object.entries(defaultDictionary).map(([key,source])=>[source,key]))
  const dictionary=selected??defaultDictionary
  await i18next.use(initReactI18next).init({
    lng:language,load:"currentOnly",fallbackLng:defaultLanguage,
    resources:{[defaultLanguage]:{translation:defaultDictionary},[language]:{translation:dictionary}},
    nsSeparator:false,keySeparator:false,interpolation:{escapeValue:false},
    returnNull:false,returnEmptyString:false,initAsync:false
  })
  document.documentElement.lang=language
  document.documentElement.dir=language==="ar"?"rtl":"ltr"
  return true
}

// Translate only interface strings and known labels. Never send content to a translation service.
export function tr(source:string,values?:Record<string,string|number>):string{
  const clean=source.trim()
  // Components may pass either the default-language source text or the
  // stable English key. Supporting both keeps new UI code readable while
  // preserving the existing source-text translation convention.
  const key=keys.get(clean)??(Object.hasOwn(defaultDictionary,clean)?clean:undefined)
  if(!key||!i18next.isInitialized)return values?source.replace(/{{(\w+)}}/g,(token,k)=>Object.hasOwn(values,k)?String(values[k]):token):source
  const value=i18next.t(key,{...values,defaultValue:clean})
  return source===clean?value:source.replace(clean,()=>value)
}
export function newTabProps(label?:string){
  const note=tr("在新标签页打开")
  return {target:"_blank",rel:"noopener noreferrer",title:label?label+" · "+note:note,"aria-description":note} as const
}
export function localizedBankLabel(label:string):string{
  const local=label.match(/ · \+(\d+) local$/)
  if(local)return localizedBankLabel(label.slice(0,-local[0].length))+" · "+tr("自采 {{count}} 个",{count:local[1]})
  return label.replace(/^(Chanshui|Dubias) 数值参考(?= · \d{4}-\d{2}-\d{2}$)/,"$1 "+tr("数值参考库"))
}
export function localizedError(source:string){
  if(!source||language===defaultLanguage)return source
  if(keys.has(source))return tr(source)
  const budget=source.match(/^每轮最多需要 (\d+) 次请求（含 1 次连通探测），超过授权上限 (\d+) 次，请选择其他方案。$/)
  if(budget)return tr("每轮最多需要 {{total}} 次请求（含 1 次连通探测），超过授权上限 {{limit}} 次，请选择其他方案。",{total:budget[1],limit:budget[2]})
  return source.split(" · ").map(piece=>tr(piece)).join(" · ")
}
export function brandName(){
  return document.querySelector<HTMLMetaElement>('meta[name="application-name"]')?.content||settings.branding.name
}
export const subtitle=()=>settings.branding.subtitle===defaultBranding.subtitle?tr(defaultBranding.subtitle):settings.branding.subtitle
export const href=(path:string)=>publicPath(path,language)
