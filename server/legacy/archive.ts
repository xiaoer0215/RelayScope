import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from "node:crypto"
import type {DatabaseSync} from "node:sqlite"
import type {Executor,SqlRow,SqlValue} from "../database.ts"
import {batchInsert} from "../database.ts"

export const historyTables=["site_price_groups","price_history","model_prices","site_alerts","clicks","comments","operation_logs","sync_jobs","health_history","detection_results","friend_links","ads","site_change_requests","site_feedback","settings"] as const
export type LegacyTable="sites"|"submissions"|typeof historyTables[number]
export function readRows(db:DatabaseSync,table:LegacyTable){
  if(table==="settings")return db.prepare("SELECT key,value FROM settings WHERE key<>'pricing_credential_key' ORDER BY key").all() as SqlRow[]
  return db.prepare("SELECT * FROM "+table+" ORDER BY id").all() as SqlRow[]
}

// Only the offline importer loads the archive key. No plaintext export or HTTP decryption route.
function seal(key:Buffer,context:string,bytes:Buffer){
  const iv=randomBytes(12)
  const cipher=createCipheriv("aes-256-gcm",key,iv)
  cipher.setAAD(Buffer.from(context))
  const data=Buffer.concat([cipher.update(bytes),cipher.final()])
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64")
}
function verify(key:Buffer,context:string,sealed:string,expected:Buffer){
  const bytes=Buffer.from(sealed,"base64")
  const decipher=createDecipheriv("aes-256-gcm",key,bytes.subarray(0,12))
  decipher.setAAD(Buffer.from(context))
  decipher.setAuthTag(bytes.subarray(12,28))
  const actual=decipher.update(bytes.subarray(28))
  try{
    decipher.final()
    if(!actual.equals(expected))throw Error("源记录已变化，需要人工核对")
  }finally{actual.fill(0)}
}

type Account={account_id:string,domain:string,original_state:string,sealed:string}
type ArchiveRow={kind:string,source_id:string,account_id:string|null,service_id:string|null,application_id:string|null,domain:string|null,sealed:string}
type Link={service?:string|null,application?:string|null,domain?:string|null}
export async function startArchive(db:DatabaseSync,tx:Executor,key:Buffer){
  if(key.length!==32)throw Error("独立归档密钥无效")
  const keyData=db.prepare("SELECT value FROM settings WHERE key='pricing_credential_key'").get()
  const sourceKey=keyData?.value?createHash("sha256").update(String(keyData.value)).digest():null
  const accounts=new Map((await tx.rows<Account>("SELECT account_id,domain,original_state,sealed FROM legacy_accounts")).map(row=>[row.account_id,row]))
  const existing=new Map((await tx.rows<ArchiveRow>("SELECT * FROM legacy_records")).map(row=>[row.kind+"/"+row.source_id,row]))
  const bySite=new Map<number,{id:string,source:SqlRow}>()
  const records:SqlValue[][]=[]
  const newAccounts:SqlValue[][]=[]
  const now=Date.now()
  let verified=0
  function importAccount(kind:LegacyTable,row:SqlRow,domain:string,known?:string|null){
    if(!row.login_password_enc&&!row.login_username)return null
    if(!row.login_password_enc||!row.login_username||!sourceKey||!domain)throw Error("站点账号资料不全")
    const matched=kind==="submissions"?bySite.get(Number(row.site_id)):undefined
    if(matched&&matched.source.login_username===row.login_username&&matched.source.login_password_enc===row.login_password_enc&&accounts.get(matched.id)?.domain===domain){
      if(known&&known!==matched.id)throw Error("关联申请与站点账号冲突")
      return matched.id
    }
    const id=known??randomUUID()
    const state=["ok","expired"].includes(String(row.credential_status))?String(row.credential_status):"unknown"
    const context=["account-v1",id,domain,state].join("/")
    const encrypted=Buffer.from(String(row.login_password_enc),"base64")
    if(encrypted.length<32||encrypted.length%16!==0)throw Error("旧站密码记录格式无效")
    const decipher=createDecipheriv("aes-256-cbc",sourceKey,encrypted.subarray(0,16))
    const first=decipher.update(encrypted.subarray(16))
    try{
      const last=decipher.final()
      const user=Buffer.from(String(row.login_username))
      const size=Buffer.alloc(4)
      size.writeUInt32BE(user.length)
      const bytes=Buffer.concat([size,user,first,last])
      last.fill(0)
      user.fill(0)
      try{
        if(bytes.length===4+size.readUInt32BE())throw Error("旧站凭据为空")
        const account=accounts.get(id)
        if(known&&!account)throw Error("找不到历史账号")
        const sealed=account?.sealed??seal(key,context,bytes)
        verify(key,context,sealed,bytes)
        if(!account){
          newAccounts.push([id,domain,state,sealed,now])
          accounts.set(id,{account_id:id,domain,original_state:state,sealed})
        }else if(account.domain!==domain||account.original_state!==state)throw Error("旧站绑定不一致")
      }finally{bytes.fill(0)}
    }finally{first.fill(0)}
    if(kind==="sites")bySite.set(Number(row.id),{id,source:row})
    verified++
    return id
  }
  function add(kind:LegacyTable,row:SqlRow,link:Link={}){
    const source=String(kind==="settings"?row.key:row.id)
    const ref=kind+"/"+source
    const old=existing.get(ref)
    const domain=link.domain??null
    const accountId=kind==="sites"||kind==="submissions"?importAccount(kind,row,domain??"",old?.account_id):null
    const {login_username,login_password_enc,ip,user_agent,...fields}=row
    const bytes=Buffer.from(JSON.stringify(fields))
    const context=JSON.stringify(["record-v1",kind,source,domain,accountId])
    try{
      if(old){
        if(old.account_id!==accountId||old.domain!==domain)throw Error("旧站来源已变化")
        verify(key,context,old.sealed,bytes)
        return
      }
      const sealed=seal(key,context,bytes)
      verify(key,context,sealed,bytes)
      records.push([kind,source,link.service??null,link.application??null,accountId,domain,sealed,now])
    }finally{bytes.fill(0)}
  }
  return {existing,add,clear:()=>sourceKey?.fill(0),async write(){
    await batchInsert(tx,"INSERT INTO legacy_accounts(account_id,domain,original_state,sealed,created_at)",newAccounts)
    await batchInsert(tx,"INSERT INTO legacy_records(kind,source_id,service_id,application_id,account_id,domain,sealed,created_at)",records)
    return {accountsAdded:newAccounts.length,accountsVerified:verified,recordsAdded:records.length}
  }}
}
