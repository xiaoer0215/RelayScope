import {migrateWebsiteOutages} from "./probe/website-outages.ts"
import {randomUUID} from "node:crypto"
import {importRating} from "./heat.ts"
import {migratePeerReviews} from "./review-peers.ts"
import {dateOf} from "./repository.ts"
import {migrateSampleDays} from "./sample-days.ts"
import {ensureMysqlReviewHistory,migrateCommunity,migrateReviewHistory} from "./community-schema.ts"
import {ensureAccessKeys,migrateProfiles} from "./community-v2.ts"
import {completeHistoricalScores} from "./historical-scores.ts"
import {batchInsert,type Database} from "./database.ts"

const schema=[
  "CREATE TABLE IF NOT EXISTS schema_log(version_num INTEGER PRIMARY KEY,created_at BIGINT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS app_config (config_id INTEGER PRIMARY KEY,revision BIGINT NOT NULL,mode_name VARCHAR(12) NOT NULL,settings TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS operators (slot INTEGER PRIMARY KEY,login_name VARCHAR(50) NOT NULL UNIQUE,password_hash VARCHAR(250) NOT NULL,created_at BIGINT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sessions (token_hash VARCHAR(64) PRIMARY KEY,`stored` TEXT NOT NULL,expires_at BIGINT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS services (service_id VARCHAR(50) PRIMARY KEY,ordinal_num INTEGER NOT NULL UNIQUE,domain VARCHAR(180) NOT NULL UNIQUE,active INTEGER NOT NULL,profile TEXT NOT NULL,revision INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS service_groups (service_id VARCHAR(50) NOT NULL,group_id VARCHAR(32) NOT NULL,position_num INTEGER NOT NULL,profile TEXT NOT NULL,PRIMARY KEY(service_id, group_id), FOREIGN KEY(service_id) REFERENCES services(service_id))",
  "CREATE TABLE IF NOT EXISTS catalog_models (model_id VARCHAR(40) PRIMARY KEY,position_num INTEGER NOT NULL,profile TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS applications (application_id VARCHAR(36) PRIMARY KEY,domain VARCHAR(180) NOT NULL,profile TEXT NOT NULL,stage VARCHAR(14) NOT NULL,review_note VARCHAR(240) NOT NULL,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS audit_events (event_id VARCHAR(36) PRIMARY KEY,happened_at BIGINT NOT NULL,actor VARCHAR(64) NOT NULL,operation VARCHAR(70) NOT NULL,resource VARCHAR(180) NOT NULL,summary VARCHAR(500) NOT NULL)",
  "CREATE TABLE IF NOT EXISTS measurements (line_id VARCHAR(24) NOT NULL,service_id VARCHAR(50) NOT NULL,group_id VARCHAR(32) NOT NULL,model_id VARCHAR(40) NOT NULL,measured_at BIGINT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY (line_id,measured_at,service_id,group_id,model_id), FOREIGN KEY(service_id) REFERENCES services(service_id))",
  "CREATE TABLE IF NOT EXISTS model_checks (run_id VARCHAR(70) PRIMARY KEY,service_id VARCHAR(50) NOT NULL,group_id VARCHAR(32) NOT NULL,model_id VARCHAR(40) NOT NULL,line_id VARCHAR(24) NOT NULL,tested_at BIGINT NOT NULL,is_published INTEGER NOT NULL,origin VARCHAR(16) NOT NULL,evidence TEXT NOT NULL,FOREIGN KEY(service_id) REFERENCES services(service_id))"
]

export async function migrate(db:Database){
  const suffix=db.driver==="mysql"?" ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin":""
  await db.run(schema[0]+suffix)
  const versions=await db.rows<{version_num:number}>("SELECT version_num FROM schema_log ORDER BY version_num DESC")
  const latest=versions[0]?.version_num??0
  if(latest>46)throw Error("数据库版本高于当前服务版本")
  if(latest<1){
    for(const statement of schema.slice(1))await db.run(statement+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[1,Date.now()])
  }
  if(latest<2){
    const verification=[
      "CREATE TABLE IF NOT EXISTS verification_suites(model_id VARCHAR(40) NOT NULL,version_num INTEGER NOT NULL,created_at BIGINT NOT NULL,profile TEXT NOT NULL,PRIMARY KEY(model_id,version_num))",
      "CREATE TABLE IF NOT EXISTS user_checks(run_id VARCHAR(70) PRIMARY KEY,viewer_hash VARCHAR(64) NOT NULL,FOREIGN KEY(run_id) REFERENCES model_checks(run_id))",
      "CREATE TABLE IF NOT EXISTS supplier_consent (grant_id VARCHAR(50) PRIMARY KEY,invite_hash VARCHAR(64) UNIQUE,expires_at BIGINT NOT NULL,service_id VARCHAR(50) NOT NULL,group_id VARCHAR(32) NOT NULL,model_id VARCHAR(40) NOT NULL,line_id VARCHAR(24) NOT NULL,base_url VARCHAR(280) NOT NULL,protocol_name VARCHAR(20) NOT NULL,model_alias VARCHAR(80) NOT NULL,created_at BIGINT NOT NULL,agreed_at BIGINT,revoked_at BIGINT,ciphertext TEXT,next_run BIGINT,summary VARCHAR(240) NOT NULL,FOREIGN KEY(service_id) REFERENCES services(service_id))"
    ]
    for(const statement of verification)await db.run(statement+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[2,Date.now()])
  }
  if(latest<3){
    const grants=[
      "CREATE TABLE IF NOT EXISTS grant_access (grant_id VARCHAR(50) PRIMARY KEY,revoke_hash VARCHAR(64) NOT NULL UNIQUE,suite_enabled INTEGER NOT NULL,next_suite BIGINT,FOREIGN KEY(grant_id) REFERENCES supplier_consent(grant_id))",
      "CREATE TABLE IF NOT EXISTS pending_domains (domain VARCHAR(180) PRIMARY KEY,application_id VARCHAR(36) NOT NULL UNIQUE,FOREIGN KEY(application_id) REFERENCES applications(application_id))"
    ]
    for(const statement of grants)await db.run(statement+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[3,Date.now()])
  }
  if(latest<4){
    const checks=[
      "CREATE TABLE IF NOT EXISTS report_scores (run_id VARCHAR(70) PRIMARY KEY,suite_num INTEGER NOT NULL,version_label VARCHAR(180) NOT NULL,verdict VARCHAR(20) NOT NULL,score INTEGER,ability INTEGER,assessment TEXT NOT NULL,FOREIGN KEY(run_id) REFERENCES model_checks(run_id))",
      "CREATE TABLE IF NOT EXISTS private_runs (run_id VARCHAR(70) PRIMARY KEY,viewer_hash VARCHAR(64) NOT NULL,model_id VARCHAR(40) NOT NULL,tested_at BIGINT NOT NULL,brief TEXT NOT NULL,report TEXT NOT NULL)",
      "CREATE TABLE IF NOT EXISTS ranking_settings (slot INTEGER PRIMARY KEY,version_num BIGINT NOT NULL)",
      "CREATE TABLE IF NOT EXISTS target_history (service_id VARCHAR(50) NOT NULL,group_id VARCHAR(32) NOT NULL,model_id VARCHAR(40) NOT NULL,valid_from BIGINT NOT NULL,PRIMARY KEY(service_id,group_id,model_id))"
    ]
    for(const statement of checks)await db.run(statement+suffix)
    await db.run("INSERT INTO ranking_settings(slot,version_num) SELECT 1,1 WHERE NOT EXISTS(SELECT 1 FROM ranking_settings WHERE slot=1)")
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[4,Date.now()])
  }
  if(latest<5)await migrateCommunity(db,suffix)
  if(latest<6){
    await db.run("CREATE TABLE IF NOT EXISTS review_appeals (appeal_id VARCHAR(36) PRIMARY KEY,review_id VARCHAR(36) NOT NULL,review_version BIGINT NOT NULL,claim_id VARCHAR(36) NOT NULL,stars INTEGER NOT NULL,body TEXT NOT NULL,issue TEXT NOT NULL,handling TEXT NOT NULL,usage_log TEXT NOT NULL,stage VARCHAR(18) NOT NULL,decision VARCHAR(480) NOT NULL,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL,UNIQUE(review_id,review_version),FOREIGN KEY(review_id) REFERENCES service_reviews(review_id),FOREIGN KEY(claim_id) REFERENCES service_claims(claim_id))"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS appeal_events (event_id VARCHAR(36) PRIMARY KEY,appeal_id VARCHAR(36) NOT NULL,stage VARCHAR(18) NOT NULL,actor VARCHAR(64) NOT NULL,happened_at BIGINT NOT NULL,FOREIGN KEY(appeal_id) REFERENCES review_appeals(appeal_id))"+suffix)
    await db.run("UPDATE service_reviews SET stage='approved' WHERE stage='pending' AND stars BETWEEN 1 AND 5 AND LENGTH(TRIM(body))>0")
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[6,Date.now()])
  }
  if(latest<7){
    await migrateSampleDays(db,suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[7,Date.now()])
  }
  if(latest<8){
    await db.run("CREATE TABLE IF NOT EXISTS website_probes (service_id VARCHAR(50) PRIMARY KEY,grant_id VARCHAR(50) NOT NULL UNIQUE,domain VARCHAR(180) NOT NULL,FOREIGN KEY(service_id) REFERENCES services(service_id),FOREIGN KEY(grant_id) REFERENCES supplier_consent(grant_id))"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[8,Date.now()])
  }
  if(latest<9){
    const community=[
      "CREATE TABLE IF NOT EXISTS member_business_profiles (member_id VARCHAR(36) PRIMARY KEY,main_domain VARCHAR(180) NOT NULL UNIQUE,business_name VARCHAR(80) NOT NULL,opened_at BIGINT NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id))",
      "CREATE TABLE IF NOT EXISTS review_identity_keys (signature_hash VARCHAR(64) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,identity_type VARCHAR(20) NOT NULL,merchant_flag INTEGER NOT NULL,created_at BIGINT NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id))",
      "CREATE TABLE IF NOT EXISTS platform_messages (message_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36),kind VARCHAR(16) NOT NULL,title VARCHAR(100) NOT NULL,body TEXT NOT NULL,created_at BIGINT NOT NULL,published_at BIGINT,FOREIGN KEY(member_id) REFERENCES members(member_id))",
      "CREATE TABLE IF NOT EXISTS message_reads (member_id VARCHAR(36) NOT NULL,message_id VARCHAR(36) NOT NULL,read_at BIGINT NOT NULL,PRIMARY KEY(member_id,message_id),FOREIGN KEY(member_id) REFERENCES members(member_id),FOREIGN KEY(message_id) REFERENCES platform_messages(message_id))"
    ]
    for(const statement of community)await db.run(statement+suffix)
    if(db.driver==="mysql"){
      const index=await db.rows("SELECT 1 AS found FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='platform_messages' AND index_name='messages_by_member'")
      if(!index.length)await db.run("CREATE INDEX messages_by_member ON platform_messages(member_id,published_at)")
    }else{
      await db.run("CREATE INDEX IF NOT EXISTS messages_by_member ON platform_messages(member_id,published_at)")
    }
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[9,Date.now()])
  }
  if(latest<10){
    const archive=[
      "CREATE TABLE IF NOT EXISTS legacy_accounts (account_id VARCHAR(36) PRIMARY KEY,domain VARCHAR(180) NOT NULL,original_state VARCHAR(16) NOT NULL,sealed TEXT NOT NULL,created_at BIGINT NOT NULL)",
      "CREATE TABLE IF NOT EXISTS legacy_records (kind VARCHAR(32) NOT NULL,source_id VARCHAR(80) NOT NULL,service_id VARCHAR(50),application_id VARCHAR(36),account_id VARCHAR(36),domain VARCHAR(180),sealed MEDIUMTEXT NOT NULL,created_at BIGINT NOT NULL,PRIMARY KEY(kind,source_id),FOREIGN KEY(service_id) REFERENCES services(service_id),FOREIGN KEY(application_id) REFERENCES applications(application_id),FOREIGN KEY(account_id) REFERENCES legacy_accounts(account_id))"
    ]
    for(const statement of archive)await db.run(statement+suffix)
    if(db.driver==="sqlite")await db.run("CREATE INDEX IF NOT EXISTS legacy_by_service ON legacy_records(service_id,kind)")
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[10,Date.now()])
  }
  if(latest<11){
    const schedules=[
      "CREATE TABLE IF NOT EXISTS probe_policy(slot INTEGER PRIMARY KEY,interval_hours INTEGER NOT NULL,revision INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS probe_periods(revision INTEGER PRIMARY KEY,active_from BIGINT NOT NULL,interval_hours INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS probe_schedule(grant_id VARCHAR(50) PRIMARY KEY,source_name VARCHAR(16) NOT NULL,repeat_suite INTEGER NOT NULL,first_run BIGINT,last_run BIGINT,report_id VARCHAR(70),has_website INTEGER NOT NULL,FOREIGN KEY(grant_id) REFERENCES supplier_consent(grant_id))"
    ]
    for(const statement of schedules)await db.run(statement+suffix)
    await db.run("INSERT INTO probe_policy(slot,interval_hours,revision) SELECT 1,6,1 WHERE NOT EXISTS(SELECT 1 FROM probe_policy WHERE slot=1)")
    await db.run("INSERT INTO probe_periods(revision,active_from,interval_hours) SELECT 1,0,6 WHERE NOT EXISTS(SELECT 1 FROM probe_periods WHERE revision=1)")
    await db.run("INSERT INTO probe_schedule(grant_id,source_name,repeat_suite,has_website) SELECT s.grant_id,'legacy',0,CASE WHEN w.domain IS NULL THEN 0 ELSE 1 END FROM supplier_consent s LEFT JOIN website_probes w ON w.grant_id=s.grant_id WHERE s.agreed_at IS NOT NULL AND s.revoked_at IS NULL AND NOT EXISTS(SELECT 1 FROM probe_schedule p WHERE p.grant_id=s.grant_id)")
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[11,Date.now()])
  }
  if(latest<12){
    await db.run("CREATE TABLE IF NOT EXISTS operator_accounts(service_id VARCHAR(50) PRIMARY KEY,domain VARCHAR(180) NOT NULL,version_id VARCHAR(32) NOT NULL,updated_at BIGINT NOT NULL,ciphertext TEXT NOT NULL,FOREIGN KEY(service_id) REFERENCES services(service_id))"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[12,Date.now()])
  }
  if(latest<13){
    for(const statement of [
      "CREATE TABLE IF NOT EXISTS directory_jobs (service_id VARCHAR(50) NOT NULL,job_kind VARCHAR(12) NOT NULL,domain VARCHAR(180) NOT NULL,due_at BIGINT NOT NULL,lease_until BIGINT NOT NULL,completed_at BIGINT,last_result TEXT,PRIMARY KEY(service_id,job_kind),FOREIGN KEY(service_id) REFERENCES services(service_id))",
      "CREATE TABLE IF NOT EXISTS directory_imports (service_id VARCHAR(50) PRIMARY KEY,domain VARCHAR(180) NOT NULL,previous_profile TEXT NOT NULL,auto_groups TEXT NOT NULL,FOREIGN KEY(service_id) REFERENCES services(service_id))",
      "CREATE TABLE IF NOT EXISTS announcement_placement (message_id VARCHAR(36) PRIMARY KEY,top_bar INTEGER NOT NULL,popup INTEGER NOT NULL,FOREIGN KEY(message_id) REFERENCES platform_messages(message_id))"
    ])await db.run(statement+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[13,Date.now()])
  }
  if(latest<14){
    await db.run("CREATE TABLE IF NOT EXISTS run_visibility (run_id VARCHAR(70) PRIMARY KEY,is_shared INTEGER NOT NULL,service_id VARCHAR(50),bound_domain VARCHAR(180),expires_at BIGINT NOT NULL,FOREIGN KEY(run_id) REFERENCES private_runs(run_id) ON DELETE CASCADE)"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS pelican_examples (service_id VARCHAR(50) NOT NULL,model_id VARCHAR(40) NOT NULL,group_id VARCHAR(40) NOT NULL,version_id VARCHAR(40) NOT NULL,domain VARCHAR(180) NOT NULL,created_at BIGINT NOT NULL,image_data TEXT NOT NULL,PRIMARY KEY(service_id,model_id,group_id),FOREIGN KEY(service_id) REFERENCES services(service_id))"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS application_accounts(application_id VARCHAR(70) PRIMARY KEY,domain VARCHAR(180) NOT NULL,version_id VARCHAR(32) NOT NULL,updated_at BIGINT NOT NULL,ciphertext TEXT NOT NULL)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[14,Date.now()])
  }
  if(latest<15){
    await db.run("CREATE TABLE IF NOT EXISTS fingerprint_banks(bank_id VARCHAR(64) PRIMARY KEY,checksum VARCHAR(64) NOT NULL UNIQUE,created_at BIGINT NOT NULL,model_count INTEGER NOT NULL,profile MEDIUMTEXT NOT NULL)"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS fingerprint_settings(slot INTEGER PRIMARY KEY,bank_id VARCHAR(64) NOT NULL,revision INTEGER NOT NULL,FOREIGN KEY(bank_id) REFERENCES fingerprint_banks(bank_id))"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[15,Date.now()])
  }
  if(latest<16){
    await db.run("CREATE TABLE IF NOT EXISTS report_baselines(run_id VARCHAR(70) PRIMARY KEY,bank_id VARCHAR(64) NOT NULL,FOREIGN KEY(run_id) REFERENCES model_checks(run_id))"+suffix)
    let cursor=""
    for(;;){
      const rows=await db.rows<{run_id:string,evidence:string}>("SELECT c.run_id,c.evidence FROM model_checks c LEFT JOIN report_baselines b ON b.run_id=c.run_id WHERE b.run_id IS NULL AND c.run_id>? ORDER BY c.run_id LIMIT 400",[cursor])
      if(!rows.length)break
      for(const row of rows){
        const bankId=JSON.parse(row.evidence)?.numeric?.bankId
        if(typeof bankId==="string"&&/^numeric-[a-f0-9]{8}-[a-f0-9]{12}$/.test(bankId))
          await db.run("INSERT INTO report_baselines(run_id,bank_id) VALUES(?,?)",[row.run_id,bankId])
        cursor=row.run_id
      }
    }
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[16,Date.now()])
  }
  if(latest<17){
    await db.transaction(async tx=>{
      await completeHistoricalScores(tx)
      await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[17,Date.now()])
    })
  }
  if(latest<18){
    await db.run("CREATE TABLE IF NOT EXISTS run_illustrations (run_id VARCHAR(70) PRIMARY KEY,image_data TEXT NOT NULL,FOREIGN KEY(run_id) REFERENCES private_runs(run_id) ON DELETE CASCADE)"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS run_heat (run_id VARCHAR(70) PRIMARY KEY,FOREIGN KEY(run_id) REFERENCES private_runs(run_id) ON DELETE CASCADE)"+suffix)
    // Only daily totals survive report expiry. Neither user IDs nor the submitted credentials are part of heat.
    await db.run("CREATE TABLE IF NOT EXISTS service_heat (service_id VARCHAR(50) NOT NULL,day_label VARCHAR(10) NOT NULL,ratings INTEGER NOT NULL,personal INTEGER NOT NULL,probe_score INTEGER NOT NULL,PRIMARY KEY(service_id,day_label),FOREIGN KEY(service_id) REFERENCES services(service_id))"+suffix)
    await db.transaction(async tx=>{
      const rows=await tx.rows<{service_id:string,updated_at:number,stars:number}>("SELECT r.service_id,r.updated_at,r.stars FROM service_reviews r JOIN members m ON m.member_id=r.member_id WHERE m.enabled=1 AND r.stage='approved' AND m.handle NOT LIKE '演示·%'")
      for(const row of rows)await importRating(tx,row.service_id,row.stars,row.updated_at)
      await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[18,Date.now()])
    })
  }
  if(latest<19){
    await db.run("CREATE TABLE IF NOT EXISTS public_recharge_rates (service_id VARCHAR(50) PRIMARY KEY,domain VARCHAR(180) NOT NULL,price DOUBLE NOT NULL,checked_at BIGINT NOT NULL,FOREIGN KEY(service_id) REFERENCES services(service_id) ON DELETE CASCADE)"+suffix)
    if(db.driver==="mysql"){
      await db.run("ALTER TABLE run_illustrations MODIFY image_data MEDIUMTEXT NOT NULL")
      await db.run("ALTER TABLE pelican_examples MODIFY image_data MEDIUMTEXT NOT NULL")
    }
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[19,Date.now()])
  }
  if(latest<20)await migrateProfiles(db,suffix)
  if(latest<21){
    await ensureAccessKeys(db)
    await migrateReviewHistory(db)
  }else if(db.driver==="mysql")await ensureMysqlReviewHistory(db)
  if(latest<22){
    await db.run("CREATE TABLE IF NOT EXISTS reply_targets(reply_id VARCHAR(36) PRIMARY KEY,parent_id VARCHAR(36) NOT NULL,FOREIGN KEY(reply_id) REFERENCES review_replies(reply_id),FOREIGN KEY(parent_id) REFERENCES review_replies(reply_id))"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[22,Date.now()])
  }
  if(latest<23){
    await db.run("CREATE TABLE IF NOT EXISTS merchant_names(member_id VARCHAR(36) PRIMARY KEY,nickname VARCHAR(48) NOT NULL,changed_at BIGINT,FOREIGN KEY(member_id) REFERENCES members(member_id))"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS company_materials(case_id VARCHAR(36) PRIMARY KEY,sealed LONGTEXT NOT NULL,expires_at BIGINT NOT NULL,FOREIGN KEY(case_id) REFERENCES enterprise_cases(case_id))"+suffix)
    await db.transaction(async tx=>{
      const historic=await tx.rows("SELECT c.member_id,c.public_id,c.settings FROM member_cards c JOIN enterprise_owners o ON o.member_id=c.member_id JOIN enterprise_cases e ON e.case_id=o.case_id LEFT JOIN merchant_names n ON n.member_id=c.member_id WHERE e.stage='approved' AND e.kind='merchant' AND n.member_id IS NULL")
      for(const c of historic){
        const name=JSON.parse(String(c.settings)).nickname||"星湾"+String(c.public_id).slice(-5)
        await tx.run("INSERT INTO merchant_names(member_id,nickname) VALUES(?,?)",[c.member_id,name])
      }
      await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[23,Date.now()])
    })
  }
  if(latest<24){
    await db.run("CREATE TABLE IF NOT EXISTS heat_sanctions(service_id VARCHAR(50) NOT NULL,domain VARCHAR(255) NOT NULL,amount BIGINT NOT NULL,imposed_at BIGINT NOT NULL,actor VARCHAR(120) NOT NULL,reason VARCHAR(450) NOT NULL,PRIMARY KEY(service_id,domain),FOREIGN KEY(service_id) REFERENCES services(service_id))"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[24,Date.now()])
  }
  if(latest<25){
    await db.run("CREATE TABLE IF NOT EXISTS pelican_runs (run_id VARCHAR(70) PRIMARY KEY,model_alias VARCHAR(80) NOT NULL,model_name VARCHAR(120) NOT NULL,tested_at BIGINT NOT NULL,expires_at BIGINT NOT NULL,verdict VARCHAR(12) NOT NULL,duration_ms BIGINT NOT NULL,`usage` TEXT,animated INTEGER NOT NULL,image_data MEDIUMTEXT NOT NULL)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[25,Date.now()])
  }
  if(latest<26){
    await db.run("CREATE TABLE IF NOT EXISTS member_emails (member_id VARCHAR(36) PRIMARY KEY,email VARCHAR(254) NOT NULL UNIQUE,verified_at BIGINT NOT NULL,FOREIGN KEY(member_id) REFERENCES members(member_id))"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS email_challenges (address_hash VARCHAR(64) NOT NULL,purpose VARCHAR(16) NOT NULL,session_hash VARCHAR(64) NOT NULL,code_hash VARCHAR(64) NOT NULL,member_id VARCHAR(36),member_epoch INTEGER,attempts INTEGER NOT NULL,created_at BIGINT NOT NULL,expires_at BIGINT NOT NULL,PRIMARY KEY(address_hash,purpose),FOREIGN KEY(member_id) REFERENCES members(member_id))"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS auth_settings (slot INTEGER PRIMARY KEY,revision INTEGER NOT NULL,sealed TEXT NOT NULL)"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS member_identities (provider VARCHAR(16) NOT NULL,subject_hash VARCHAR(64) NOT NULL,member_id VARCHAR(36) NOT NULL,created_at BIGINT NOT NULL,PRIMARY KEY(provider,subject_hash),UNIQUE(member_id,provider),FOREIGN KEY(member_id) REFERENCES members(member_id))"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS oauth_flows (session_hash VARCHAR(64) PRIMARY KEY,state_hash VARCHAR(64) NOT NULL,provider VARCHAR(16) NOT NULL,sealed TEXT NOT NULL,expires_at BIGINT NOT NULL)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[26,Date.now()])
  }
  if(latest<27){
    await db.run("CREATE TABLE IF NOT EXISTS directory_metadata (service_id VARCHAR(50) PRIMARY KEY,domain VARCHAR(180) NOT NULL,notices MEDIUMTEXT,notice_count INTEGER,payment_methods TEXT,methods_at BIGINT,checked_at BIGINT NOT NULL,FOREIGN KEY(service_id) REFERENCES services(service_id) ON DELETE CASCADE)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[27,Date.now()])
  }
  if(latest<28){
    const indexes=db.driver==="mysql"?",INDEX support_member(member_id,created_at),INDEX support_queue(reply_id,created_at)":""
    await db.run("CREATE TABLE IF NOT EXISTS support_tickets (ticket_id VARCHAR(36) PRIMARY KEY,member_id VARCHAR(36) NOT NULL,title VARCHAR(80) NOT NULL,body TEXT NOT NULL,created_at BIGINT NOT NULL,reply_id VARCHAR(36) UNIQUE,FOREIGN KEY(member_id) REFERENCES members(member_id),FOREIGN KEY(reply_id) REFERENCES platform_messages(message_id)"+indexes+")"+suffix)
    if(db.driver==="sqlite"){
      await db.run("CREATE INDEX IF NOT EXISTS support_member ON support_tickets(member_id,created_at)")
      await db.run("CREATE INDEX IF NOT EXISTS support_queue ON support_tickets(reply_id,created_at)")
    }
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[28,Date.now()])
  }
  if(latest<29){
    await db.run("CREATE TABLE IF NOT EXISTS directory_model_lists (service_id VARCHAR(50) PRIMARY KEY,domain VARCHAR(180) NOT NULL,approved_models TEXT NOT NULL,unlinked MEDIUMTEXT,checked_at BIGINT,FOREIGN KEY(service_id) REFERENCES services(service_id) ON DELETE CASCADE)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[29,Date.now()])
  }
  if(latest<30){
    await db.run("CREATE TABLE IF NOT EXISTS heat_alerts (alert_id VARCHAR(36) PRIMARY KEY,service_id VARCHAR(50) NOT NULL,domain VARCHAR(180) NOT NULL,day_label VARCHAR(10) NOT NULL,before_yesterday INTEGER NOT NULL,yesterday INTEGER NOT NULL,today INTEGER NOT NULL,stage VARCHAR(12) NOT NULL,penalty VARCHAR(12),created_at BIGINT NOT NULL,reviewed_at BIGINT,reviewer VARCHAR(120),reason VARCHAR(450),UNIQUE(service_id,domain,day_label),FOREIGN KEY(service_id) REFERENCES services(service_id))"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS heat_alert_adjustments (service_id VARCHAR(50) NOT NULL,domain VARCHAR(180) NOT NULL,day_label VARCHAR(10) NOT NULL,amount BIGINT NOT NULL,created_at BIGINT NOT NULL,actor VARCHAR(120) NOT NULL,reason VARCHAR(450) NOT NULL,PRIMARY KEY(service_id,domain,day_label),FOREIGN KEY(service_id) REFERENCES services(service_id))"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[30,Date.now()])
  }
  if(latest<31){
    await db.run("CREATE TABLE IF NOT EXISTS message_targets (message_id VARCHAR(36) PRIMARY KEY,section_name VARCHAR(32) NOT NULL,destination VARCHAR(320) NOT NULL,FOREIGN KEY(message_id) REFERENCES platform_messages(message_id) ON DELETE CASCADE)"+suffix)
    const destination=db.driver==="mysql"?"CONCAT('account/support?ticket=',t.ticket_id)":"'account/support?ticket='||t.ticket_id"
    await db.run("INSERT INTO message_targets(message_id,section_name,destination) SELECT t.reply_id,'support',"+destination+" FROM support_tickets t JOIN platform_messages p ON p.message_id=t.reply_id AND p.member_id=t.member_id WHERE NOT EXISTS (SELECT 1 FROM message_targets n WHERE n.message_id=t.reply_id)")
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[31,Date.now()])
  }
  if(latest<32){
    const id=db.driver==="mysql"?"BIGINT AUTO_INCREMENT PRIMARY KEY":"INTEGER PRIMARY KEY"
    const index=db.driver==="mysql"?",INDEX heat_entries_site(service_id,domain,day_label,happened_at,entry_id)":""
    await db.run("CREATE TABLE IF NOT EXISTS heat_entries (entry_id "+id+",service_id VARCHAR(50) NOT NULL,domain VARCHAR(180) NOT NULL,source_name VARCHAR(16) NOT NULL,day_label VARCHAR(10) NOT NULL,effective_day VARCHAR(10) NOT NULL,happened_at BIGINT NOT NULL,amount BIGINT NOT NULL,credited BIGINT NOT NULL,FOREIGN KEY(service_id) REFERENCES services(service_id) ON DELETE CASCADE"+index+")"+suffix)
    if(db.driver==="sqlite")await db.run("CREATE INDEX IF NOT EXISTS heat_entries_site ON heat_entries(service_id,domain,day_label,happened_at,entry_id)")
    await db.transaction(async tx=>{
      // Keep the known decision timestamps even after a later reversal removes the live sanction.
      const records=await tx.rows(
        "SELECT service_id,domain,day_label,created_at AS at_ms,-amount AS delta,'revoke' AS kind FROM heat_alert_adjustments "+
        "UNION ALL SELECT service_id,domain,NULL,imposed_at,-2*amount,'freeze' FROM heat_sanctions")
      for(const row of records){
        const day=dateOf(Number(row.at_ms))
        await tx.run("INSERT INTO heat_entries(service_id,domain,source_name,day_label,effective_day,happened_at,amount,credited) "+
          "SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM heat_entries WHERE service_id=? AND domain=? AND source_name=? AND happened_at=?)",
          [row.service_id,row.domain,row.kind,day,row.day_label??day,row.at_ms,row.delta,row.delta,row.service_id,row.domain,row.kind,row.at_ms])
      }
      await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[32,Date.now()])
    })
  }
  if(latest<33){
    await db.run("CREATE TABLE IF NOT EXISTS model_price_source (slot INTEGER PRIMARY KEY,revision INTEGER NOT NULL,settings TEXT NOT NULL)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[33,Date.now()])
  }
  if(latest<34){
    await db.run("CREATE TABLE IF NOT EXISTS application_tokens (application_id VARCHAR(36) PRIMARY KEY,domain VARCHAR(180) NOT NULL,group_name VARCHAR(80) NOT NULL,version_id VARCHAR(32) NOT NULL,updated_at BIGINT NOT NULL,ciphertext TEXT NOT NULL,FOREIGN KEY(application_id) REFERENCES applications(application_id) ON DELETE CASCADE)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[34,Date.now()])
  }
  if(latest<35){
    await db.run("CREATE TABLE IF NOT EXISTS model_price_rollback_batches (batch_id VARCHAR(36) PRIMARY KEY,created_at BIGINT NOT NULL)"+suffix)
    await db.run("CREATE TABLE IF NOT EXISTS model_price_rollback_items (batch_id VARCHAR(36) NOT NULL,model_id VARCHAR(40) NOT NULL,imported_revision INTEGER NOT NULL,previous_official_price MEDIUMTEXT,previous_released_on VARCHAR(10),PRIMARY KEY(batch_id,model_id),FOREIGN KEY(batch_id) REFERENCES model_price_rollback_batches(batch_id) ON DELETE CASCADE)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[35,Date.now()])
  }
  if(latest<36){
    await db.run("CREATE TABLE IF NOT EXISTS report_cleanup_previews (preview_id VARCHAR(36) PRIMARY KEY,operator_name VARCHAR(64) NOT NULL,criteria TEXT NOT NULL,candidate_ids MEDIUMTEXT NOT NULL,created_at BIGINT NOT NULL,expires_at BIGINT NOT NULL,consumed_at BIGINT)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[36,Date.now()])
  }
  if(latest<37){
    await db.run("CREATE TABLE IF NOT EXISTS member_favorites (member_id VARCHAR(36) NOT NULL,service_id VARCHAR(50) NOT NULL,domain VARCHAR(180) NOT NULL,saved_at BIGINT NOT NULL,PRIMARY KEY(member_id,service_id),FOREIGN KEY(member_id) REFERENCES members(member_id) ON DELETE CASCADE,FOREIGN KEY(service_id) REFERENCES services(service_id) ON DELETE CASCADE)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[37,Date.now()])
  }
  if(latest<38){
    // MySQL DDL commits independently. A retry after an interrupted upgrade
    // must not add the version column twice or replace existing credentials.
    const columns=await db.rows<{name:string}>(db.driver==="mysql"?
      "SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='supplier_consent'":
      "PRAGMA table_info(supplier_consent)")
    if(!columns.some(c=>c.name==="token_revision"))await db.run("ALTER TABLE supplier_consent ADD COLUMN token_revision INTEGER NOT NULL DEFAULT 1")
    await db.transaction(async tx=>{
      const now=Date.now()
      await tx.run("UPDATE supplier_consent SET revoked_at=?,invite_hash=NULL,summary=? WHERE agreed_at IS NULL AND revoked_at IS NULL AND invite_hash IS NOT NULL AND expires_at>?",[now,"邀请已停用，请由认证站长自助授权。",now])
      await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[38,now])
    })
  }
  if(latest<39)await migratePeerReviews(db,suffix)
  if(latest<40){
    await db.run("CREATE TABLE IF NOT EXISTS trial_passes (offer_id VARCHAR(36) NOT NULL,member_id VARCHAR(36) NOT NULL,pass_hash VARCHAR(64) NOT NULL UNIQUE,ciphertext TEXT,calls_left INTEGER NOT NULL,PRIMARY KEY(offer_id,member_id),FOREIGN KEY(offer_id,member_id) REFERENCES offer_usage(offer_id,member_id) ON DELETE CASCADE)"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[40,Date.now()])
  }
  if(latest<41){
    await db.run("CREATE TABLE IF NOT EXISTS offer_claims (claim_id VARCHAR(36) PRIMARY KEY,offer_id VARCHAR(36) NOT NULL,member_id VARCHAR(36) NOT NULL,used_at BIGINT NOT NULL,stage VARCHAR(18) NOT NULL,card_id VARCHAR(36),pass_hash VARCHAR(64) UNIQUE,ciphertext TEXT,calls_left INTEGER,FOREIGN KEY(offer_id) REFERENCES offers(offer_id),FOREIGN KEY(member_id) REFERENCES members(member_id))"+suffix)
    for(const [name,fields] of [["offer_claims_by_member","member_id,used_at"],["offer_claims_by_offer","offer_id,member_id,used_at"]]){
      if(db.driver==="mysql"){
        const index=await db.rows("SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='offer_claims' AND index_name=?",[name])
        if(index.length)continue
      }
      await db.run("CREATE INDEX "+(db.driver==="mysql"?"":"IF NOT EXISTS ")+name+" ON offer_claims("+fields+")")
    }
    await db.transaction(async tx=>{
      while(true){
        const usage=await tx.rows<{offer_id:string,member_id:string,used_at:number,stage:string,card_id:string|null,pass_hash:string|null,ciphertext:string|null,calls_left:number|null}>("SELECT u.offer_id,u.member_id,u.used_at,u.stage,u.card_id,p.pass_hash,p.ciphertext,p.calls_left FROM offer_usage u LEFT JOIN trial_passes p ON p.offer_id=u.offer_id AND p.member_id=u.member_id WHERE NOT EXISTS (SELECT 1 FROM offer_claims c WHERE c.offer_id=u.offer_id AND c.member_id=u.member_id) LIMIT 500")
        if(!usage.length)break
        await batchInsert(tx,"INSERT INTO offer_claims(claim_id,offer_id,member_id,used_at,stage,card_id,pass_hash,ciphertext,calls_left)",
          usage.map(row=>[randomUUID(),row.offer_id,row.member_id,row.used_at,row.stage,row.card_id,row.pass_hash,row.ciphertext,row.calls_left]))
        if(usage.length<500)break
      }
      await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[41,Date.now()])
    })
  }
  if(latest<42){
    // Replies are immutable. Their IDs, not the parent review's version, identify each report.
    await db.run("CREATE TABLE IF NOT EXISTS review_reply_flags (flag_id VARCHAR(36) PRIMARY KEY,reply_id VARCHAR(36) NOT NULL,member_id VARCHAR(36) NOT NULL,reason VARCHAR(480) NOT NULL,stage VARCHAR(12) NOT NULL,created_at BIGINT NOT NULL,note VARCHAR(450) NOT NULL,UNIQUE(reply_id,member_id),FOREIGN KEY(reply_id) REFERENCES review_replies(reply_id),FOREIGN KEY(member_id) REFERENCES members(member_id))"+suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[42,Date.now()])
  }
  if(latest<43){
    // Each entry is either a member follow-up or a reference to an existing private
    // platform reply. Keep its message ID so upgraded tickets retain read receipts.
    await db.run("CREATE TABLE IF NOT EXISTS support_entries (ticket_id VARCHAR(36) NOT NULL,sequence_num INTEGER NOT NULL,created_at BIGINT NOT NULL,member_body TEXT,reply_id VARCHAR(36) UNIQUE,PRIMARY KEY(ticket_id,sequence_num),FOREIGN KEY(ticket_id) REFERENCES support_tickets(ticket_id) ON DELETE CASCADE,FOREIGN KEY(reply_id) REFERENCES platform_messages(message_id))"+suffix)
    const columns=await db.rows<{name:string}>(db.driver==="mysql"?
      "SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='support_tickets'":
      "PRAGMA table_info(support_tickets)")
    if(!columns.some(c=>c.name==="revision"))await db.run("ALTER TABLE support_tickets ADD COLUMN revision INTEGER NOT NULL DEFAULT 0")
    if(!columns.some(c=>c.name==="updated_at"))await db.run("ALTER TABLE support_tickets ADD COLUMN updated_at BIGINT")
    await db.transaction(async tx=>{
      await tx.run("INSERT INTO support_entries(ticket_id,sequence_num,created_at,reply_id) SELECT t.ticket_id,1,p.created_at,p.message_id FROM support_tickets t JOIN platform_messages p ON p.message_id=t.reply_id AND p.member_id=t.member_id WHERE t.revision=0 AND NOT EXISTS (SELECT 1 FROM support_entries e WHERE e.ticket_id=t.ticket_id)")
      await tx.run("UPDATE support_tickets SET updated_at=COALESCE((SELECT e.created_at FROM support_entries e WHERE e.ticket_id=support_tickets.ticket_id AND e.sequence_num=1),created_at),revision=CASE WHEN reply_id IS NULL THEN 0 ELSE 1 END WHERE updated_at IS NULL")
      // Once a member replies, reply_id is cleared to put the ticket back in the
      // queue. Historical messages must still be excluded from both inboxes.
      const destination=tx.driver==="mysql"?"CONCAT('account/support?ticket=',e.ticket_id)":"'account/support?ticket='||e.ticket_id"
      await tx.run("INSERT INTO message_targets(message_id,section_name,destination) SELECT e.reply_id,'support',"+destination+" FROM support_entries e WHERE e.reply_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM message_targets n WHERE n.message_id=e.reply_id)")
      await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[43,Date.now()])
    })
  }
  if(latest<44){
    await migrateWebsiteOutages(db,suffix)
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[44,Date.now()])
  }
  if(latest<45){
    // MySQL DDL can commit before the version row. Retrying must keep all
    // selected presets, and legacy envelopes retain their original scope.
    const columns=await db.rows<{name:string}>(db.driver==="mysql"?
      "SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='probe_schedule'":
      "PRAGMA table_info(probe_schedule)")
    if(!columns.some(c=>c.name==="preset_name"))await db.run("ALTER TABLE probe_schedule ADD COLUMN preset_name VARCHAR(16) NOT NULL DEFAULT 'model'")
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[45,Date.now()])
  }
  if(latest<46){
    const index=db.driver==="mysql"?",INDEX api_catalog_due(next_run,lease_until)":""
    await db.run("CREATE TABLE IF NOT EXISTS api_catalog_sources (service_id VARCHAR(50) PRIMARY KEY,domain VARCHAR(180) NOT NULL,address VARCHAR(280) NOT NULL,protocol_name VARCHAR(20) NOT NULL,group_ids TEXT NOT NULL,feed_settings TEXT,interval_hours INTEGER NOT NULL,version_id VARCHAR(32) NOT NULL,ciphertext TEXT NOT NULL,next_run BIGINT NOT NULL,lease_until BIGINT NOT NULL,last_run BIGINT,last_result TEXT,FOREIGN KEY(service_id) REFERENCES services(service_id) ON DELETE CASCADE"+index+")"+suffix)
    if(db.driver==="sqlite")await db.run("CREATE INDEX IF NOT EXISTS api_catalog_due ON api_catalog_sources(next_run,lease_until)")
    await db.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[46,Date.now()])
  }
}
