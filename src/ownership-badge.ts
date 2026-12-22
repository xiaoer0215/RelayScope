import {siteRoute} from "./public-paths.ts"

export const badgePath="/badges/site-profile.svg"
export function ownershipBadge(origin:string,site:{id:string,domain:string},proof:string){
  const image=origin+badgePath+"?claim="+encodeURIComponent(proof.replace(/^relayscope=/,""))
  const link=origin+"/"+siteRoute(site)
  const html='<a href="'+link+'" rel="noopener noreferrer" target="_blank"><img src="'+image+'" width="166" height="30" alt="RelayScope" /></a>'
  const markdown="[![RelayScope]("+image+")]("+link+")"
  return {image,link,html,markdown}
}
