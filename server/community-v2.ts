import type {Database,Executor} from "./database.ts"
import {randomInt,randomUUID} from "node:crypto"
import {defaultProfile} from "../src/access.ts"
import {AppError} from "./validation.ts"

const tables=[
  "member_cards(member_id VARCHAR(36) PRIMARY KEY,public_id VARCHAR(9) NOT NULL UNIQUE,settings TEXT NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id))",
  "member_avatars(member_id VARCHAR(36) PRIMARY KEY,image_id VARCHAR(36) NOT NULL UNIQUE,encoded MEDIUMTEXT NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id))",
  "member_access(member_id VARCHAR(36) PRIMARY KEY,role_name VARCHAR(18) NOT NULL,permissions TEXT NOT NULL,changed_at BIGINT NOT NULL,grant_key VARCHAR(36) NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id))",
  "enterprise_cases(case_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,legal_name VARCHAR(100) NOT NULL,registration VARCHAR(64) NOT NULL,kind VARCHAR(12) NOT NULL,evidence TEXT NOT NULL,stage VARCHAR(12) NOT NULL,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL,note VARCHAR(450) NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id))",
  "enterprise_owners(member_id VARCHAR(36) PRIMARY KEY,registration VARCHAR(64) NOT NULL UNIQUE,case_id VARCHAR(36) NOT NULL UNIQUE,FOREIGN KEY(case_id) REFERENCES enterprise_cases(case_id))",
  "review_weights(review_id VARCHAR(36) PRIMARY KEY,action_name VARCHAR(10) NOT NULL,changed_at BIGINT NOT NULL,FOREIGN KEY(review_id) REFERENCES service_reviews(review_id))",
  "review_versions(review_id VARCHAR(36) NOT NULL,review_version BIGINT NOT NULL,stars INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(review_id,review_version),FOREIGN KEY(review_id) REFERENCES service_reviews(review_id))",
  "review_images(image_id VARCHAR(36) PRIMARY KEY,review_id VARCHAR(36) NOT NULL,image_order INTEGER NOT NULL,encoded MEDIUMTEXT NOT NULL,review_version BIGINT NOT NULL,UNIQUE(review_id,review_version,image_order),FOREIGN KEY(review_id) REFERENCES service_reviews(review_id))",
  "review_replies(reply_id VARCHAR(36) PRIMARY KEY,review_id VARCHAR(36) NOT NULL,member_id VARCHAR(36),is_official INTEGER NOT NULL,body TEXT NOT NULL,created_at BIGINT NOT NULL,FOREIGN KEY(review_id) REFERENCES service_reviews(review_id))",
  "review_flags(flag_id VARCHAR(36) PRIMARY KEY,review_id VARCHAR(36) NOT NULL,review_version BIGINT NOT NULL,member_id VARCHAR(36) NOT NULL,reason VARCHAR(480) NOT NULL,body TEXT NOT NULL,stars INTEGER NOT NULL,stage VARCHAR(12) NOT NULL,created_at BIGINT NOT NULL,note VARCHAR(450) NOT NULL,UNIQUE(review_id,review_version,member_id),FOREIGN KEY(review_id) REFERENCES service_reviews(review_id))",
  "low_ratings(review_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,created_at BIGINT NOT NULL,FOREIGN KEY(review_id) REFERENCES service_reviews(review_id))",
  "risk_flags(flag_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36) NOT NULL UNIQUE,total_count INTEGER NOT NULL,streak_count INTEGER NOT NULL,stage VARCHAR(12) NOT NULL,updated_at BIGINT NOT NULL,note VARCHAR(450) NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id))"
]

// Keep the five-character suffix and the existing unique database key.
function nextPublicId(){
  const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  for(;;){
    let suffix=""
    for(let i=0;i<5;i++)suffix+=alphabet[randomInt(alphabet.length)]
    if(/[A-Z]/.test(suffix)&&/\d/.test(suffix))return "Max_"+suffix
  }
}

export async function createCard(tx:Executor,id:string,handleKey:string,nickname=""){
  const insert="INSERT INTO member_cards(member_id,public_id,settings) VALUES(?,?,?)"
  for(let attempt=0;attempt<50;attempt++){
    const value=nextPublicId()
    if(value.toLowerCase()===handleKey.toLowerCase())continue
    try{
      await tx.run(insert,[id,value,JSON.stringify({...defaultProfile,nickname})])
      return value
    }catch(error){
      if(!(error instanceof Error)||!(/UNIQUE constraint failed: member_cards|Duplicate entry/.test(error.message)))throw error
      const [card]=await tx.rows("SELECT public_id FROM member_cards WHERE member_id=?",[id])
      if(card)return String(card.public_id)
    }
  }
  throw new AppError(503,"暂时无法分配公开 ID，请重试。")
}

export async function ensureMemberCards(db:Database){
  const missing=await db.rows<{member_id:string,handle_key:string}>("SELECT m.member_id,m.handle_key FROM members m LEFT JOIN member_cards c ON c.member_id=m.member_id WHERE c.member_id IS NULL")
  if(missing.length)await db.transaction(async tx=>{
    for(const row of missing)await createCard(tx,row.member_id,row.handle_key)
  })
}

export async function lowRatingStats(tx:Executor,member:string,legacy=false){
  // Schema 20 predates review_conflicts. Schema 39 revisits those authors.
  const filter=legacy?"":" AND NOT EXISTS (SELECT 1 FROM review_conflicts p WHERE p.review_id=r.review_id)"
  const [count]=await tx.rows("SELECT COUNT(*) AS n FROM low_ratings r WHERE r.member_id=?"+filter,[member])
  const total=Number(count.n)
  const latest=await tx.rows("SELECT r.stars FROM service_reviews r WHERE r.member_id=? AND r.stage='approved'"+filter+" ORDER BY r.updated_at DESC,r.review_id DESC",[member])
  const end=latest.findIndex(r=>Number(r.stars)>=3)
  return {total,streak:end<0?latest.length:end}
}
export async function recordLowRating(tx:Executor,member:string,review:string,time:number,legacy=false){
  const [prior]=await tx.rows("SELECT review_id FROM low_ratings WHERE review_id=?",[review])
  if(prior)return
  await tx.run("INSERT INTO low_ratings(review_id,member_id,created_at) VALUES(?,?,?)",[review,member,time])
  const {total,streak}=await lowRatingStats(tx,member,legacy)
  if(total<10)return
  const [flag]=await tx.rows("SELECT flag_id FROM risk_flags WHERE member_id=?",[member])
  if(!flag)await tx.run("INSERT INTO risk_flags(flag_id,member_id,total_count,streak_count,stage,updated_at,note) VALUES(?,?,?,?,'open',?,'')",[randomUUID(),member,total,streak,time])
  else await tx.run("UPDATE risk_flags SET total_count=?,streak_count=?,updated_at=?,stage='open',note='' WHERE member_id=?",[total,streak,time,member])
}

export async function ensureAccessKeys(db:Database){
  const columns=db.driver==="mysql"?await db.rows("SELECT column_name AS name FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member_access'"):await db.rows("PRAGMA table_info(member_access)")
  if(!columns.some(c=>c.name==="grant_key"))await db.run("ALTER TABLE member_access ADD COLUMN grant_key VARCHAR(36)")
  const missing=await db.rows("SELECT member_id FROM member_access WHERE grant_key IS NULL")
  for(const {member_id} of missing)await db.run("UPDATE member_access SET grant_key=? WHERE member_id=? AND grant_key IS NULL",[randomUUID(),member_id])
}

export async function migrateProfiles(db:Database,suffix:string){
  for(const table of tables)await db.run("CREATE TABLE IF NOT EXISTS "+table+suffix)
  for(const [name,table,columns] of [
    ["review_reply_order","review_replies","review_id,created_at"],["low_by_author","low_ratings","member_id,created_at"],
    ["enterprise_by_member","enterprise_cases","member_id,created_at"]
  ]){
    if(db.driver==="mysql"){
      if(!(await db.rows("SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=? AND index_name=?",[table,name])).length)
        await db.run("CREATE INDEX "+name+" ON "+table+"("+columns+")")
    }else await db.run("CREATE INDEX IF NOT EXISTS "+name+" ON "+table+"("+columns+")")
  }
  await db.transaction(async tx=>{
    // Historical appeals have a recorded decision. Keep the original rating excluded,
    // and restore the associated review only when the version still matches.
    const upheld=await tx.rows("SELECT r.review_id FROM service_reviews r JOIN review_appeals a ON r.review_id=a.review_id AND r.updated_at=a.review_version WHERE a.stage='upheld' AND r.stage='rejected'")
    for(const row of upheld){
      await tx.run("UPDATE service_reviews SET stage='approved' WHERE review_id=?",[row.review_id])
      await tx.run("INSERT INTO review_weights(review_id,action_name,changed_at) VALUES(?,'excluded',?)",[row.review_id,Date.now()])
    }
    const reviews=await tx.rows<{member_id:string,review_id:string,updated_at:number}>("SELECT r.member_id,r.review_id,r.updated_at FROM service_reviews r JOIN members m ON m.member_id=r.member_id WHERE r.stars<3 AND r.stage='approved' AND m.handle NOT LIKE '演示·%' ORDER BY r.updated_at")
    for(const row of reviews)await recordLowRating(tx,row.member_id,row.review_id,row.updated_at,true)
    await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[20,Date.now()])
  })
}
