import type {Database,Executor} from "./database.ts"
import type {ReviewAction} from "../src/access.ts"
import {topicsFromProfile} from "./profiles.ts"
import {recordRating} from "./heat.ts"
import {dateOf} from "./repository.ts"
import {lowRatingStats} from "./community-v2.ts"

const verifiedSites=" FROM service_owners o JOIN service_claims c ON c.claim_id=o.claim_id AND c.service_id=o.service_id "+
  "AND c.member_id=o.member_id AND c.domain=o.domain AND c.stage='approved' AND c.proof<>'demo-only' "+
  "JOIN services s ON s.service_id=o.service_id AND s.domain=o.domain AND s.active=1"
type Site={domain:string,profile:string}
type HistoricReview=Site&{review_id:string,member_id:string,service_id:string,updated_at:number,stars:number,enabled:number,action:ReviewAction}

// Keep only the relationship, never the author's other domains, in the review.
function relationship(sites:Site[],target:Site){
  if(sites.some(site=>site.domain===target.domain))return "owner"
  if(!sites.length)return
  const topics=topicsFromProfile(target.profile)
  if(topics.length&&sites.some(site=>topicsFromProfile(site.profile).some(topic=>topics.includes(topic))))return "peer"
}
export async function recordReviewRelationship(tx:Executor,member:string,id:string,site:Site){
  const sites=await tx.rows<Site>("SELECT s.domain,s.profile"+verifiedSites+" WHERE o.member_id=?",[member])
  const kind=relationship(sites,site)
  if(kind)await tx.run("INSERT INTO review_conflicts(review_id,kind) VALUES(?,?)",[id,kind])
  return kind
}

export async function migratePeerReviews(db:Database,suffix:string){
  await db.run("CREATE TABLE IF NOT EXISTS review_conflicts (review_id VARCHAR(36) PRIMARY KEY,kind VARCHAR(8) NOT NULL,FOREIGN KEY(review_id) REFERENCES service_reviews(review_id) ON DELETE CASCADE)"+suffix)
  await db.transaction(async tx=>{
    const now=Date.now()
    // Older versions did not store site categories with a review. Only use
    // verified ownership and an exact category match, never the display name.
    const byOwner=new Map<string,Site[]>()
    for(const site of await tx.rows<Site&{member_id:string}>("SELECT o.member_id,s.domain,s.profile"+verifiedSites)){
      const sites=byOwner.get(site.member_id)??[]
      sites.push(site)
      byOwner.set(site.member_id,sites)
    }
    for(const [member,sites] of byOwner){
      const rows=await tx.rows<HistoricReview>("SELECT r.review_id,r.service_id,r.stars,r.updated_at,m.enabled,s.domain,s.profile,COALESCE(w.action_name,'normal') AS action "+
        "FROM service_reviews r JOIN members m ON m.member_id=r.member_id JOIN services s ON s.service_id=r.service_id "+
        "LEFT JOIN review_weights w ON w.review_id=r.review_id LEFT JOIN review_conflicts p ON p.review_id=r.review_id "+
        "WHERE r.member_id=? AND r.stage='approved' AND m.handle NOT LIKE '演示·%' AND p.review_id IS NULL",[member])
      let changed=false
      for(const row of rows){
        const kind=relationship(sites,row)
        if(!kind)continue
        changed=true
        await tx.run("INSERT INTO review_conflicts(review_id,kind) VALUES(?,?)",[row.review_id,kind])
        // Keep past moderation decisions and the original ledger intact.
        // A compensating event uses the review day when calculating monthly heat.
        if(row.enabled)await recordRating(tx,row.service_id,row.stars,0,now,row.action,"excluded",dateOf(row.updated_at))
      }
      if(!changed)continue
      const [flag]=await tx.rows("SELECT stage FROM risk_flags WHERE member_id=?",[member])
      if(!flag)continue
      const {total,streak}=await lowRatingStats(tx,member)
      const stage=total<10?"closed":flag.stage
      await tx.run("UPDATE risk_flags SET total_count=?,streak_count=?,stage=?,updated_at=? WHERE member_id=?",[total,streak,stage,now,member])
    }
    await tx.run("INSERT INTO schema_log(version_num,created_at) VALUES (?,?)",[39,now])
  })
}
