import type {CompactCatalog,CompactService,PublicSummaryIndex,RouteLabel,RouteRef,ServiceSummary} from "./contracts.ts"

// A route's upstream id is only unique within a service. Intern the complete
// label, never the id alone. Model order also determines the default link.
export function encodeCatalogSummary(index:PublicSummaryIndex):CompactCatalog{
  const routeLabels:RouteLabel[]=[],modelSets:number[][]=[]
  const labels=new Map<string,number>(),sets=new Map<string,number>()
  const services=index.services.map(({groups,listing,...site}):CompactService=>{
    const routes=groups.map(({id,name,protocol,use,ratio,planId,modelRefs}):RouteRef=>{
      const label:RouteLabel=[id,name,protocol]
      if(use&&use!==name)label.push(use)
      const key=JSON.stringify(label)
      let route=labels.get(key)
      if(route===undefined){
        route=routeLabels.push(label)-1
        labels.set(key,route)
      }
      const members=modelRefs.join(",")
      let models=sets.get(members)
      if(models===undefined){
        models=modelSets.push(modelRefs)-1
        sets.set(members,models)
      }
      return planId?[route,models,ratio,planId]:[route,models,ratio]
    })
    // When a service has live routes, listing brands and model ids are
    // derived from those routes. Unrouted listings still need their plans.
    return {...site,routes,listing:listing&&routes.length?{website:listing.website}:listing}
  })
  return {...index,services,routeLabels,modelSets}
}

export function decodeCatalogSummary(index:CompactCatalog|PublicSummaryIndex):PublicSummaryIndex{
  // A previous server or an edge cache may still return a v0.0.11 summary.
  if(!("routeLabels" in index))return index
  const {routeLabels,modelSets,services,...catalog}=index
  return {...catalog,services:services.map(({routes,listing,...site}):ServiceSummary=>{
    const groups=routes.map(([label,models,ratio,planId])=>{
      const [id,name,protocol,use]=routeLabels[label]
      return {id,name,protocol,use,modelRefs:modelSets[models],ratio,planId}
    })
    if(!listing||"modelRefs" in listing)return {...site,groups,listing}
    const modelRefs=[...new Set(groups.flatMap(group=>group.modelRefs))]
    const brands=[...new Set(modelRefs.map(i=>catalog.models[i].brand))]
    return {...site,groups,listing:{...listing,brands,modelRefs,plans:[],asOf:null}}
  })}
}
