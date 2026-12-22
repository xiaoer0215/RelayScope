// Only the conventional www hostname is interchangeable with the bare domain.
export function siteHost(domain:string){
  return domain.toLowerCase().replace(/\.$/,"").replace(/^www\.(?=[^.]+\.)/,"")
}
export function proofHosts(domain:string){
  return Array.from(new Set([siteHost(domain),domain])).map(host=>"_relayscope."+host)
}
export function siteLogoUrl(raw:string,domain:string){
  if(!/^https:\/\//i.test(raw)||/[\\\s@?#]/.test(raw))return
  try{
    const url=new URL(raw)
    if(url.protocol!=="https:"||url.port||url.username||url.password||url.search||url.hash||
       siteHost(url.hostname)!==siteHost(domain)||url.pathname==="/"||/^\/(\/|%2f|%5c)/i.test(url.pathname))return
    return url
  }catch{return}
}
