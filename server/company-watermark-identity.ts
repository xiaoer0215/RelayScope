export type CompanyWatermarkIdentity={brand:string,domain:string}

const fallbackDomain="平台域名未配置"

function validHostname(hostname:string){
  if(/^\[[a-f0-9:]+\]$/iu.test(hostname))return hostname.length<=45
  if(hostname.length>253||!/^[a-z0-9.-]+$/iu.test(hostname))return false
  const labels=hostname.endsWith(".")?hostname.slice(0,-1).split("."):hostname.split(".")
  return labels.length>0&&labels.every(label=>label.length>0&&label.length<=63&&!label.startsWith("-")&&!label.endsWith("-"))
}

export function companyWatermarkIdentity(siteName:unknown,publicOrigin:unknown):CompanyWatermarkIdentity{
  const name=typeof siteName==="string"?siteName.trim():""
  const brand=name.length>0&&name.length<=36&&!/[<>\u0000-\u001f\u007f]/u.test(name)?name:"本站"
  let domain=fallbackDomain
  if(typeof publicOrigin==="string"&&publicOrigin.length<=512){
    try{
      const origin=new URL(publicOrigin)
      const hostname=origin.hostname
      if(origin.origin===publicOrigin&&["http:","https:"].includes(origin.protocol)&&!origin.username&&!origin.password&&validHostname(hostname))
        domain=hostname
    }catch{return {brand,domain:fallbackDomain}}
  }
  return {brand,domain}
}
