// Merchant registration stores a host only. It never grants control of a listed site.
export function merchantDomain(input:string):string|undefined{
  const raw=input.trim()
  if(!raw||raw.length>2048||/[\s\\]/.test(raw))return
  const host=raw.replace(/^https?:\/\//i,"").split(/[/?#]/,1)[0]
  // Check the original authority too. URL silently discards an explicit default port.
  if(!host||/[:@%]/.test(host))return
  let domain:string
  try{domain=new URL("https://"+host).hostname.replace(/\.$/,"")}catch{return}
  if(domain.startsWith("www.")&&domain.slice(4).includes("."))domain=domain.slice(4)
  if(!/^(?=.{4,180}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain))return
  if(/(?:^|\.)(localhost|internal|intranet|local|lan|onion|home|arpa|invalid)$/.test(domain))return
  return domain
}

export function merchantName(input:string,domain:string,siteName?:string){
  const name=input.trim()
  if(name&&merchantDomain(name)!==domain)return name
  if(siteName&&siteName.length>=2&&siteName.length<=80)return siteName
  const label=domain.length<=80?domain:domain.slice(0,80).replace(/[.-]+$/,"")
  return label.charAt(0).toUpperCase()+label.slice(1)
}

export function validMerchantName(name:string){
  return name.length>=2&&name.length<=80&&!/[\u0000-\u001f\u007f]|:\/\//.test(name)&&/[\p{L}\p{N}]/u.test(name)
}
