import {parse,type DefaultTreeAdapterMap} from "parse5"
import {badgePath,ownershipBadge} from "../src/ownership-badge.ts"
import {readPublic} from "./detect.ts"
import {publicHost} from "./network.ts"
import type {FastifyInstance} from "fastify"

// A public directory link is not a certification. The artwork never asserts ownership.
const badge='<svg xmlns="http://www.w3.org/2000/svg" width="166" height="30" viewBox="0 0 166 30" role="img" aria-label="RelayScope"><rect width="166" height="30" rx="5" fill="#162b43"/><path d="m9 23 8-16h7l-8 16zm10 0 3-6 6 6zm5-7 4-9h3c5 0 5 9-2 9z" fill="#ff7042"/><text x="40" y="20" fill="white" font-size="14" font-weight="bold" font-family="Arial,sans-serif">RelayScope</text><path fill="none" stroke="#a8c6df" stroke-width="1.6" d="M143 20l10-10m-9 0h9v9"/></svg>'

export function registerBadge(app:FastifyInstance){
  app.get(badgePath,async(_,reply)=>reply.type("image/svg+xml; charset=utf-8")
    .header("Content-Security-Policy","default-src 'none'; sandbox")
    .header("Cross-Origin-Resource-Policy","cross-origin")
    .header("Cache-Control","public, max-age=86400").send(badge))
}

export function containsBadge(html:string,expected:ReturnType<typeof ownershipBadge>){
  type Entry={node:DefaultTreeAdapterMap["node"],anchor?:string}
  const stack:Entry[]=[{node:parse(html)}]
  while(stack.length){
    const entry=stack.pop()!
    const node=entry.node
    let anchor=entry.anchor
    if("tagName" in node){
      const attr=(name:string)=>node.attrs.find(a=>a.name===name)?.value
      if(node.namespaceURI!=="http://www.w3.org/1999/xhtml"||
         ["script","template","style","noscript","textarea","iframe","object","code","pre","form","article","blockquote"].includes(node.tagName)||
         attr("hidden")!==undefined||/\b(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\D|$))/i.test(attr("style")??""))continue
      if(node.tagName==="a")anchor=attr("href")??""
      if(node.tagName==="img"&&attr("src")===expected.image&&(anchor===undefined||anchor===expected.link)&&
        !node.attrs.some(a=>a.name==="srcset"||a.name.startsWith("on")||(["width","height"].includes(a.name)&&Number.parseInt(a.value,10)<=1)))return true
    }
    if("childNodes" in node)for(const child of node.childNodes)stack.push({node:child,anchor})
  }
  return false
}

export async function matchHomepageBadge(origin:string,site:{id:string,domain:string},proof:string,signal:AbortSignal){
  const host=await publicHost(site.domain,signal)
  const data=await readPublic(host,"/",signal,768*1024)
  return !!data&&!signal.aborted&&containsBadge(data.toString("utf8"),ownershipBadge(origin,site,proof))
}
