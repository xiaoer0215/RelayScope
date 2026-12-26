type OrderedModel={id:string,name:string,alias:string,releasedOn?:string}
type VendorModel={id:string,vendor:string,brand:string}

export function newestModelFirst<T extends OrderedModel>(models:T[]):T[]{
  return [...models].sort((a,b)=>(b.releasedOn??"").localeCompare(a.releasedOn??"")||
    a.name.localeCompare(b.name,"zh-CN",{numeric:true})||a.alias.localeCompare(b.alias,"en",{numeric:true})||
    a.id.localeCompare(b.id,"en",{numeric:true}))
}

export function protocolForVendor<T extends VendorModel,P extends string>(
  catalog:T[],vendor:string,selectedIds:string[],preferred:(brand:string)=>P
):P|undefined{
  const candidates=catalog.filter(model=>model.vendor===vendor)
  const selected=candidates.find(model=>selectedIds.includes(model.id))
  if(selected)return preferred(selected.brand)
  const protocols=new Set(candidates.map(model=>preferred(model.brand)))
  return protocols.size===1?protocols.values().next().value:undefined
}
