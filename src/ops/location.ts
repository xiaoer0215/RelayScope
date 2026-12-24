export function readOpsLocation(hash:string){
  const [path,query=""]=hash.replace(/^#\/?/,"").split("?",2)
  const [section,view="",encoded="",...extra]=path.split("/")
  const list={section:section||"overview",view:"",id:"",params:new URLSearchParams()}
  if(extra.length||!view)return list
  try{
    return {...list,view,id:decodeURIComponent(encoded),params:new URLSearchParams(query)}
  }catch{
    // A malformed link should still let the operator use the module list.
    return list
  }
}

export function opsLocation(section:string,view="",id=""){
  return "#"+[section,view,id].filter(Boolean).map(encodeURIComponent).join("/")
}
