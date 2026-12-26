import {parse,type DefaultTreeAdapterMap} from "parse5"

// Read inert HTML once. Attribute and text values are already entity-decoded by
// parse5; strings inside scripts, comments and templates are not declarations.
export function siteMetadata(html?:string){
  const values=new Map<string,string>()
  const icons:string[]=[],logos:string[]=[],images:string[]=[]
  const fields=new Set(["og:site_name","application-name","og:title","twitter:title",
    "description","og:description","twitter:description","og:image","og:image:url","twitter:image","twitter:image:src"])
  const add=(list:string[],url:string)=>{
    if(url&&list.length<32&&!list.includes(url))list.push(url)
  }
  const nodes:DefaultTreeAdapterMap["node"][]=html?[parse(html.slice(0,384000))]:[]
  while(nodes.length){
    const node=nodes.pop()!
    if("tagName" in node){
      if(node.namespaceURI!=="http://www.w3.org/1999/xhtml"||
        ["script","style","template","noscript","iframe","object","textarea","code","pre"].includes(node.tagName))continue
      const attr=(name:string)=>node.attrs.find(item=>item.name===name)?.value.trim()??""
      if(node.tagName==="title"&&!values.has("title")){
        const title=node.childNodes.map(child=>"value" in child?child.value:"").join("").trim()
        if(title)values.set("title",title)
      }else if(node.tagName==="meta"){
        const key=(attr("name")||attr("property")).toLowerCase()
        const value=attr("content")
        if(fields.has(key)&&value&&!values.has(key))values.set(key,value)
      }else if(node.tagName==="link"){
        const rel=attr("rel").toLowerCase().split(/\s+/)
        const href=attr("href")
        if(rel.some(r=>r==="icon"||r==="apple-touch-icon"||r==="apple-touch-icon-precomposed"))add(icons,href)
        else if(rel.includes("preload")&&attr("as").toLowerCase()==="image")
          add(/(?:logo|favicon|brandmark)/i.test(href)?logos:images,href)
      }else if(node.tagName==="img"&&/(?:\blogo\b|(?:^|[\s/_-])logo_|站标|站標|標誌|徽标)/i.test([attr("alt"),attr("class"),attr("id"),attr("src")].join(" "))){
        add(logos,attr("src"))
      }
    }
    if("childNodes" in node)for(let i=node.childNodes.length-1;i>=0;i--)nodes.push(node.childNodes[i])
  }
  // A section title often precedes the brand, e.g. "首页 | Example AI".
  // Split spaced dashes only, so product names such as Grid-AI stay intact.
  const section=/^(?:首页|首頁|主页|主頁|登录|登入|控制台|定价|定價|价格|價格|home(?:page)?|sign in|login|dashboard|pricing|model pricing)$/i
  const titles=["title","og:title","twitter:title"].map(key=>values.get(key)
    ?.split(/\s+[-–]\s+|[|｜—]/).map(part=>part.trim()).find(part=>part&&!section.test(part)))
  const names=[values.get("og:site_name"),values.get("application-name"),...titles]
  const descriptions=["description","og:description","twitter:description"].map(key=>values.get(key))
  for(const key of ["og:image","og:image:url","twitter:image","twitter:image:src"]){
    const image=values.get(key)
    if(image)add(/(?:logo|favicon|brandmark)/i.test(image)?logos:images,image)
  }
  return {names,descriptions,icons,logos,images}
}
