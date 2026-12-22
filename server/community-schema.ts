import type {Database} from "./database.ts"

const reviewColumns="(review_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,service_id VARCHAR(50) NOT NULL,stars INTEGER NOT NULL,body TEXT NOT NULL,stage VARCHAR(16) NOT NULL,updated_at BIGINT NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id),FOREIGN KEY(service_id) REFERENCES services(service_id))"
const tables=[
  "members (member_id VARCHAR(36) PRIMARY KEY,handle VARCHAR(40) NOT NULL,handle_key VARCHAR(80) NOT NULL UNIQUE,password_hash VARCHAR(250) NOT NULL,viewer_id VARCHAR(64) NOT NULL,joined_at BIGINT NOT NULL,enabled INTEGER NOT NULL,epoch INTEGER NOT NULL,points BIGINT NOT NULL,credit BIGINT NOT NULL)",
  "submissions_by_member (application_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,service_id VARCHAR(50),FOREIGN KEY(application_id) REFERENCES applications(application_id),FOREIGN KEY(member_id) REFERENCES members(member_id))",
  "service_claims (claim_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,service_id VARCHAR(50) NOT NULL,domain VARCHAR(180) NOT NULL,proof VARCHAR(80) NOT NULL,stage VARCHAR(20) NOT NULL,created_at BIGINT NOT NULL,verified_at BIGINT,updated_at BIGINT NOT NULL,note VARCHAR(240) NOT NULL,FOREIGN KEY(service_id) REFERENCES services(service_id),FOREIGN KEY(member_id) REFERENCES members(member_id))",
  "service_owners (service_id VARCHAR(50) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,claim_id VARCHAR(36) NOT NULL UNIQUE,domain VARCHAR(180) NOT NULL,verified_at BIGINT NOT NULL,FOREIGN KEY(claim_id) REFERENCES service_claims(claim_id))",
  "service_extras (service_id VARCHAR(50) PRIMARY KEY,listed_at BIGINT NOT NULL,ad_order INTEGER NOT NULL,ad_until BIGINT NOT NULL,platform VARCHAR(32) NOT NULL,logo_id VARCHAR(64),FOREIGN KEY(service_id) REFERENCES services(service_id))",
  "brand_files (logo_id VARCHAR(64) PRIMARY KEY,media_type VARCHAR(30) NOT NULL,encoded TEXT NOT NULL)",
  "visit_keys (day_label VARCHAR(10) NOT NULL,scope_id VARCHAR(60) NOT NULL,signature VARCHAR(64) NOT NULL,PRIMARY KEY(day_label,scope_id,signature))",
  "visit_counts (day_label VARCHAR(10) NOT NULL,scope_id VARCHAR(60) NOT NULL,visitors BIGINT NOT NULL,PRIMARY KEY(day_label,scope_id))",
  "member_ledger (entry_id VARCHAR(70) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,event_name VARCHAR(70) NOT NULL,points INTEGER NOT NULL,credit INTEGER NOT NULL,created_at BIGINT NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id))",
  "payment_orders (order_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,cents INTEGER NOT NULL,channel VARCHAR(20) NOT NULL,stage VARCHAR(18) NOT NULL,provider_ref VARCHAR(100) UNIQUE,created_at BIGINT NOT NULL,paid_at BIGINT,FOREIGN KEY(member_id) REFERENCES members(member_id))",
  "service_reviews "+reviewColumns,
  "offers (offer_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,service_id VARCHAR(50) NOT NULL,kind VARCHAR(18) NOT NULL,title VARCHAR(64) NOT NULL,details VARCHAR(300) NOT NULL,total INTEGER NOT NULL,remaining INTEGER NOT NULL,stage VARCHAR(20) NOT NULL,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL,scope TEXT NOT NULL,ciphertext TEXT,note VARCHAR(240) NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id),FOREIGN KEY(service_id) REFERENCES services(service_id))",
  "voucher_inventory (card_id VARCHAR(36) PRIMARY KEY,offer_id VARCHAR(36) NOT NULL,secret_hash VARCHAR(64) NOT NULL UNIQUE,ciphertext TEXT,recipient VARCHAR(36),claimed_at BIGINT,FOREIGN KEY(offer_id) REFERENCES offers(offer_id))",
  "offer_usage (offer_id VARCHAR(36) NOT NULL,member_id VARCHAR(36) NOT NULL,used_at BIGINT NOT NULL,stage VARCHAR(18) NOT NULL,card_id VARCHAR(36),PRIMARY KEY(offer_id,member_id),FOREIGN KEY(offer_id) REFERENCES offers(offer_id),FOREIGN KEY(member_id) REFERENCES members(member_id))",
  "points_checkin (member_id VARCHAR(36) NOT NULL,day_label VARCHAR(10) NOT NULL,PRIMARY KEY(member_id,day_label),FOREIGN KEY(member_id) REFERENCES members(member_id))"
]
const indexes=[
  ["measurement_by_scope","measurements","service_id,group_id,model_id,line_id,measured_at"],
  ["public_history","model_checks","is_published,tested_at"],
  ["personal_by_viewer","private_runs","viewer_hash,tested_at"],
  ["my_runs","user_checks","viewer_hash"],
  ["ledger_by_user","member_ledger","member_id,created_at"],
  ["claim_by_member","service_claims","member_id,created_at"],
  ["application_by_member","submissions_by_member","member_id"],
  ["reviews_by_service","service_reviews","service_id,stage,updated_at"],
  ["offers_by_service","offers","service_id,stage"],
  ["events_by_time","audit_events","happened_at"],
  ["visit_by_scope","visit_counts","scope_id,day_label"],
  ["sessions_by_expiry","sessions","expires_at"],
  ["consent_queue","supplier_consent","line_id,next_run"]
]
export async function migrateCommunity(db:Database,suffix:string){
  for(const table of tables)await db.run("CREATE TABLE IF NOT EXISTS "+table+suffix)
  for(const [name,table,columns] of indexes){
    if(db.driver==="mysql"){
      const exists=await db.rows("SELECT 1 AS found FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=? AND index_name=?",[table,name])
      if(exists.length)continue
    }
    await db.run("CREATE INDEX "+(db.driver==="sqlite"?"IF NOT EXISTS ":"")+name+" ON "+table+"("+columns+")")
  }
  await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[5,Date.now()])
}

const memberIndex="reviews_by_member"
const memberColumns=" ON service_reviews(member_id,service_id,updated_at)"

// Some v21 MySQL installations kept the old constraint because the metadata
// column NON_UNIQUE was returned in uppercase. Repair those on startup too.
export async function ensureMysqlReviewHistory(db:Database){
  const indexes=await db.rows<{name:string,is_unique:number,cols:string}>(
    "SELECT index_name AS name, (non_unique=0) AS is_unique, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS cols FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='service_reviews' GROUP BY index_name,non_unique")
  // Install a replacement for the member FK before removing its unique index.
  if(!indexes.some(i=>i.name===memberIndex))await db.run("CREATE INDEX "+memberIndex+memberColumns)
  for(const item of indexes){
    if(Number(item.is_unique)!==1||!["member_id,service_id","service_id,member_id"].includes(item.cols))continue
    if(!/^[a-zA-Z0-9_]+$/.test(item.name)||item.name==="PRIMARY")throw Error("评价表索引名称不受支持")
    await db.run("ALTER TABLE service_reviews DROP INDEX `"+item.name+"`")
  }
}

export async function migrateReviewHistory(db:Database){
  if(db.driver==="mysql"){
    await ensureMysqlReviewHistory(db)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[21,Date.now()])
    return
  }
  // SQLite cannot drop a table-level UNIQUE constraint in place. Migrations
  // run on the sole connection before any request/worker is started.
  const [table]=await db.rows("SELECT sql FROM sqlite_schema WHERE name='service_reviews' AND type='table'")
  const rebuild=/UNIQUE\s*\(\s*member_id\s*,\s*service_id\s*\)/i.test(String(table.sql))
  if(rebuild)await db.run("PRAGMA foreign_keys=OFF")
  try{
    await db.transaction(async tx=>{
      if(rebuild){
        await tx.run("CREATE TABLE service_reviews_v21 "+reviewColumns)
        const fields="review_id,member_id,service_id,stars,body,stage,updated_at"
        await tx.run("INSERT INTO service_reviews_v21("+fields+") SELECT "+fields+" FROM service_reviews")
        await tx.run("DROP TABLE service_reviews")
        await tx.run("ALTER TABLE service_reviews_v21 RENAME TO service_reviews")
        await tx.run("CREATE INDEX reviews_by_service ON service_reviews(service_id,stage,updated_at)")
        if((await tx.rows("PRAGMA foreign_key_check")).length)throw Error("评价关联检查失败，已中止升级")
      }
      await tx.run("CREATE INDEX IF NOT EXISTS "+memberIndex+memberColumns)
      await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[21,Date.now()])
    })
  }finally{if(rebuild)await db.run("PRAGMA foreign_keys=ON")}
}
