import type {Executor} from "./database.ts"

const probe="中文简体與繁體 · 𠮷 · 🌍 · e\u0301 · العربية"
const textFields=["name","summary","intro","notice","topics","announcements"] as const

// This diagnostic deliberately uses SELECT/PRAGMA only. A question mark may be
// intentional, so suspected fields are reported without rewriting their data.
export async function inspectDatabaseEncoding(db:Executor,service?:string){
  const [roundtrip]=await db.rows<{sample:string}>("SELECT ? AS sample",[probe])
  const session=db.driver==="mysql"
    ?(await db.rows("SELECT @@character_set_client AS client,@@character_set_connection AS `connection`,@@character_set_results AS results,@@character_set_database AS database_charset,@@collation_connection AS connection_collation"))[0]
    :(await db.rows("PRAGMA encoding"))[0]
  const incompatibleColumns=db.driver==="mysql"?await db.rows<{table_name:string,column_name:string,character_set:string}>(
    "SELECT TABLE_NAME AS table_name,COLUMN_NAME AS column_name,CHARACTER_SET_NAME AS character_set FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND CHARACTER_SET_NAME IS NOT NULL AND CHARACTER_SET_NAME<>'utf8mb4' ORDER BY TABLE_NAME,ORDINAL_POSITION"):[]
  let profile:{found:boolean,validJson?:boolean,suspectedFields?:{field:string,replacementCharacters:number,questionMarkRuns:number}[],snapshotCandidates?:string[]}|undefined
  if(service){
    const [row]=await db.rows<{profile:string,previous_profile:string|null}>(
      "SELECT s.profile,d.previous_profile FROM services s LEFT JOIN directory_imports d ON d.service_id=s.service_id AND d.domain=s.domain WHERE s.service_id=?",[service])
    profile={found:!!row}
    if(row){
      try{
        const value=JSON.parse(row.profile) as Record<string,unknown>
        const asText=(raw:unknown)=>typeof raw==="string"?raw:Array.isArray(raw)?raw.filter(v=>typeof v==="string").join("\n"):""
        const suspectedFields=textFields.flatMap(field=>{
          const text=asText(value[field])
          const replacementCharacters=[...text.matchAll(/\uFFFD/gu)].length
          const questionMarkRuns=[...text.matchAll(/\?{3,}/g)].length
          return replacementCharacters||questionMarkRuns?[{field,replacementCharacters,questionMarkRuns}]:[]
        })
        profile={found:true,validJson:true,suspectedFields}
        if(suspectedFields.length&&row.previous_profile){
          let previous:Record<string,unknown>|undefined
          try{previous=JSON.parse(row.previous_profile)}catch{previous=undefined}
          if(previous&&previous.id===service&&previous.domain===value.domain){
            profile.snapshotCandidates=suspectedFields.map(item=>item.field).filter(field=>{
              const text=asText(previous[field])
              return text.trim()&&!/\uFFFD|\?{3,}/u.test(text)
            })
          }
        }
      }catch{profile={found:true,validJson:false}}
    }
  }
  const sessionUtf8=db.driver==="mysql"
    ?[session?.client,session?.connection,session?.results].every(value=>value==="utf8mb4")
    :session?.encoding==="UTF-8"
  return {driver:db.driver,roundtrip:roundtrip?.sample===probe,sessionUtf8,session,incompatibleColumns,...(profile?{profile}:{})}
}
