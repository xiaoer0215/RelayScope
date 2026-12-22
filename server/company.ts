import {createCipheriv,createDecipheriv,createHmac,randomBytes,randomInt,randomUUID} from "node:crypto"
import sharp from "sharp"
import type {FastifyInstance} from "fastify"
import {z} from "zod"
import type {CompanyMaterials,DocumentField,Enterprise,EnterpriseCase} from "../src/access.ts"
import {matchText,operator,rate} from "./auth.ts"
import {secret,type Database,type Executor} from "./database.ts"
import {cleanImage,imageData,singleImageBody} from "./member-media.ts"
import {requireMember} from "./members.ts"
import {notifyMember} from "./notifications.ts"
import {configuration,recordChange} from "./repository.ts"
import {companyWatermarkIdentity} from "./company-watermark-identity.ts"
import {safeContent,visibleText} from "./text.ts"
import {AppError} from "./validation.ts"

declare module "fastify"{
  interface Session {companyRead?:{id:string,actor:string,at:number}}
}

const lifetime=30*86400000
const caseFields="e.case_id AS id,e.legal_name AS name,e.kind,e.stage,e.created_at AS createdAt,e.note"
const person=z.string().trim().normalize("NFKC").min(2).max(80).regex(/^[\p{L}\p{M} ·.'’-]+$/u)
const previewInput=z.object({
  expectedMember:z.uuid(),field:z.enum(["license","front","back","authorization"]),materials:imageData
}).strict()
const signedImage=z.object({
  image:imageData,expiresAt:z.int().positive(),signature:z.string().regex(/^[a-f0-9]{64}$/)
}).strict()
const documentImage=z.union([imageData,signedImage])
const documents=z.object({
  representative:person,agent:person,delegated:z.boolean(),
  contact:z.string().trim().max(160).refine(v=>z.email().safeParse(v).success||/^\+?[\d ()-]{7,25}$/.test(v)&&v.replace(/\D/g,"").length>=7,"请填写有效的联系电话或邮箱。"),
  license:documentImage,front:documentImage,back:documentImage,authorization:documentImage.optional(),consent:z.literal(true)
}).strict()
const application=z.object({
  name:visibleText(100),registration:z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{6,64}$/),
  kind:z.enum(["enterprise","merchant"]),expectedMember:z.uuid(),evidence:visibleText(1500),materials:documents
}).strict()

function materialKey(env:NodeJS.ProcessEnv){
  const value=secret(env,"COMPANY_KEY")
  if(!/^[0-9a-f]{64}$/i.test(value)||["SESSION_SECRET","SUPPLIER_KEY","OFFER_KEY","VISIT_SECRET","PAYMENT_SECRET","COLLECTOR_SECRET","AUTH_KEY"].some(k=>secret(env,k).toLowerCase()===value.toLowerCase()))
    throw new AppError(503,"企业认证资料加密未配置，请联系管理员。")
  return Buffer.from(value,"hex")
}
function seal(data:CompanyMaterials&{watermarkVersion?:number},id:string,member:string,key:Buffer){
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv)
  cipher.setAAD(Buffer.from("relayscope/company/v1/"+id+"/"+member))
  const bytes=Buffer.from(JSON.stringify(data))
  try{
    const encrypted=Buffer.concat([cipher.update(bytes),cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64")
  }finally{bytes.fill(0)}
}
function open(data:string,id:string,member:string,key:Buffer):CompanyMaterials&{watermarkVersion?:number}{
  const bytes=Buffer.from(data,"base64")
  const cipher=createDecipheriv("aes-256-gcm",key,bytes.subarray(0,12))
  cipher.setAAD(Buffer.from("relayscope/company/v1/"+id+"/"+member))
  cipher.setAuthTag(bytes.subarray(12,28))
  let plain:Buffer|undefined
  try{
    plain=Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()])
    return JSON.parse(plain.toString("utf8"))
  }catch{throw new AppError(503,"无法读取认证资料，请检查专用密钥。")}
  finally{plain?.fill(0)}
}

const watermarkVersion=3
const previewLifetime=30*60000
type PreviewContext={member:string,session:string,prior?:string,brand:string,domain:string}
// The browser keeps the preview until submission. Only the exact marked image issued
// for this session, document slot and application may skip server-side watermarking.
function previewSignature(key:Buffer,context:PreviewContext,field:DocumentField,image:string,expiresAt:number){
  const signingKey=createHmac("sha256",key).update("relayscope/company/preview/v1").digest()
  try{
    const {member,session,prior,brand,domain}=context
    return createHmac("sha256",signingKey)
      .update(JSON.stringify([member,session,prior,brand,domain,watermarkVersion,field,expiresAt]))
      .update(image).digest("hex")
  }finally{signingKey.fill(0)}
}
async function prepareDocument(key:Buffer,context:PreviewContext,field:DocumentField,value:z.infer<typeof documentImage>){
  if(typeof value==="string")return watermarkCompanyDocument(await cleanImage(value),context.brand,context.domain)
  const {image,expiresAt,signature}=value
  if(expiresAt<=Date.now()||!matchText(signature,previewSignature(key,context,field,image,expiresAt)))
    throw new AppError(409,"图片预览已过期，请重新选择。")
  return image
}

const watermarkFont="sans bold"
let fontReady:Promise<boolean>|undefined
async function requireWatermarkFont(){
  // Pango can silently substitute a box containing a Unicode number. A real 一 is
  // a single wide, shallow stroke. Never accept or hand out an unmarked document.
  fontReady??=sharp({text:{text:"一",font:watermarkFont+" 64"}}).metadata()
    .then(({height,width})=>width>32&&height>0&&height<width*.4)
    .catch(()=>false)
  if(!await fontReady)throw new AppError(503,"企业认证水印字体不可用，请联系管理员。")
}

// Rasterise at twice the target resolution. Use the rendered width rather than
// counting characters: a brand can mix CJK, ASCII, punctuation and spaces.
async function documentLabel(siteName:string,domain:string,width:number,size:number){
  const brand=siteName.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  const host=domain.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  const prefix="仅限 "+brand+"（"+host+"）"
  const suffix="网站企业认证使用，其他使用无效"
  const font=watermarkFont+" "+size*2
  const text=prefix+" "+suffix
  const full=sharp({text:{text,font}})
  const dimensions=await full.metadata()
  let label=full
  if(dimensions.width>width*2){
    const heading=await sharp({text:{text:prefix,font}}).metadata()
    const lines=Math.ceil(heading.width/(width*2))
    const balancedWidth=lines>1?Math.max(size*32,Math.ceil(heading.width/lines)+size*2):width*2
    label=sharp({text:{text:prefix+"\n"+suffix,font,align:"center",wrap:"char",width:Math.min(width*2,balancedWidth),spacing:3}})
  }
  const meta=await label.metadata()
  return label.resize({width:Math.min(width,Math.ceil(meta.width/2))}).greyscale().raw().toBuffer({resolveWithObject:true})
}

async function watermarkCompanyDocument(data:string,siteName:string,domain:string){
  await requireWatermarkFont()
  const source=Buffer.from(data,"base64")
  let pixels:Buffer|undefined
  let output:Buffer|undefined
  try{
    const input=sharp(source,{limitInputPixels:24000000,failOn:"error"})
    const {width:originalWidth,height:originalHeight}=await input.metadata()
    if(!originalWidth||!originalHeight)throw new Error("missing dimensions")
    const width=Math.max(320,originalWidth),height=Math.max(180,originalHeight)
    const columns=Math.max(1,Math.floor(width/470),Math.ceil(width/Math.max(420,height*2.25)))
    const cellWidth=width/columns
    const [footer,label]=await Promise.all([
      documentLabel(siteName,domain,width-32,Math.max(16,Math.min(30,Math.round(width/36)))),
      documentLabel(siteName,domain,Math.floor(cellWidth*.86),Math.max(14,Math.min(23,Math.round(cellWidth/28))))
    ])
    // Leave room for all four corners of the rotated label on wide panoramic scans.
    const angle=Math.min(18,Math.floor(180/Math.PI*Math.asin(Math.max(0,Math.min(1,(height-label.info.height-4)/label.info.width)))))
    const diagonal=await sharp(label.data,{raw:label.info}).rotate(-angle,{background:"#000"})
      .greyscale().raw().toBuffer({resolveWithObject:true})
    const rows=Math.max(1,Math.floor(height/Math.max(153,diagonal.info.height+14)))
    const footerHeight=footer.info.height+24
    const left=Math.floor((width-originalWidth)/2),top=Math.floor((height-originalHeight)/2)
    // The footer is appended so a date or a seal at the edge remains visible.
    pixels=await input.flatten({background:"#fff"}).toColourspace("srgb").removeAlpha()
      .extend({left,right:width-originalWidth-left,top,bottom:height-originalHeight-top+footerHeight,background:"#fff"})
      .raw().timeout({seconds:5}).toBuffer()
    for(let i=width*height*3;i<pixels.length;i+=3){
      pixels[i]=16;pixels[i+1]=33;pixels[i+2]=59
    }
    // Preserve contrast on both dark photos and light paper, even within a single stroke.
    for(let row=0;row<=rows;row++){
      const band=row===rows
      const mask=band?footer:diagonal
      const {width:w,height:h}=mask.info
      for(let col=0;col<(band?1:columns);col++){
        const x=Math.round((band?width/2:(col+.5)*cellWidth)-w/2)
        const y=band?height+12:Math.round((row+.5)*height/rows-h/2)
        if(x<0||y<0||x+w>width||y+h>(band?height+footerHeight:height))throw new Error("label exceeds canvas")
        for(let dy=0;dy<h;dy++){
          for(let dx=0;dx<w;dx++){
            const coverage=mask.data[dy*w+dx]
            if(!coverage)continue
            const i=((y+dy)*width+x+dx)*3
            const dark=pixels[i]*.21+pixels[i+1]*.72+pixels[i+2]*.07<125
            const ink=band||dark?255:15
            const alpha=coverage/255*(band?1:.36)
            for(let c=i;c<i+3;c++)pixels[c]=Math.round(pixels[c]+(ink-pixels[c])*alpha)
          }
        }
      }
    }
    output=await sharp(pixels,{raw:{width,height:height+footerHeight,channels:3}}).webp({quality:88}).timeout({seconds:5}).toBuffer()
    if(output.length>3*1024*1024)throw new Error("watermarked image too large")
    return output.toString("base64")
  }catch{
    throw new AppError(400,"无法为认证图片嵌入专用水印，请重新选择图片。")
  }finally{source.fill(0);pixels?.fill(0);output?.fill(0)}
}

export async function enterpriseCase(tx:Executor,id:string){
  const [item]=await tx.rows<Enterprise>("SELECT "+caseFields+" FROM enterprise_cases e WHERE e.member_id=? ORDER BY e.created_at DESC,e.case_id DESC LIMIT 1",[id])
  return item
}

async function assignMerchantName(tx:Executor,member:string){
  const [existing]=await tx.rows("SELECT member_id FROM merchant_names WHERE member_id=?",[member])
  if(existing)return
  const [account]=await tx.rows("SELECT handle_key FROM members WHERE member_id=?",[member])
  let name=""
  do{
    name=["青屿","星湾","云岬","远帆","松林","晴川","云栈","海风"][randomInt(8)]+randomInt(10000,100000)
  }while(name===account.handle_key)
  await tx.run("INSERT INTO merchant_names(member_id,nickname) VALUES(?,?)",[member,name])
}

export async function expireCompanyDocuments(db:Database,now=Date.now()){
  const due=await db.rows("SELECT d.case_id,e.member_id FROM company_materials d JOIN enterprise_cases e ON e.case_id=d.case_id WHERE d.expires_at<=?",[now])
  if(!due.length)return
  await db.transaction(async tx=>{
    for(const row of due){
      const changed=await tx.run("UPDATE enterprise_cases SET stage='rejected',note=?,updated_at=? WHERE case_id=? AND stage='pending'",["核验资料已过期并清除，请重新提交。",now,row.case_id])
      await tx.run("DELETE FROM company_materials WHERE case_id=? AND expires_at<=?",[row.case_id,now])
      if(changed){
        await notifyMember(tx,String(row.member_id),"company","认证资料已过期","核验资料已过期并清除，请重新提交。","account/company")
        await recordChange(tx,"系统","认证资料到期清除",String(row.case_id),"")
      }
    }
  })
}

export async function registerCompanies(app:FastifyInstance,db:Database,env:NodeJS.ProcessEnv){
  const guard={onRequest:app.csrfProtection}
  const lock=db.driver==="mysql"?" FOR UPDATE":""
  await expireCompanyDocuments(db)
  const timer=setInterval(()=>void expireCompanyDocuments(db).catch(()=>app.log.error("企业认证资料过期清理失败")),3600000)
  timer.unref()
  app.addHook("onClose",async()=>{clearInterval(timer)})

  app.post("/api/v1/account/company/preview",{...guard,config:rate(24),bodyLimit:singleImageBody},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store")
    const user=await requireMember(db,req)
    let input:z.infer<typeof previewInput>
    try{input=previewInput.parse(req.body)}finally{req.body=undefined}
    if(input.expectedMember!==user.member_id)throw new AppError(409,"登录账号已切换，请核对后重新提交。")
    const prior=await enterpriseCase(db,user.member_id)
    if(prior&&["approved","pending"].includes(prior.stage))throw new AppError(409,"已有企业认证或待审核申请。")
    const key=materialKey(env)
    try{
      const {settings}=await configuration(db)
      const context={member:user.member_id,session:req.session.sessionId,prior:prior?.id,...companyWatermarkIdentity(settings.branding.name,env.PUBLIC_ORIGIN)}
      const image=await prepareDocument(key,context,input.field,input.materials)
      const expiresAt=Date.now()+previewLifetime
      return {image,expiresAt,signature:previewSignature(key,context,input.field,image,expiresAt)}
    }finally{key.fill(0)}
  })
  app.post("/api/v1/account/company",{...guard,config:rate(5,3600000),bodyLimit:4*singleImageBody},async req=>{
    const user=await requireMember(db,req)
    let input:z.infer<typeof application>
    try{input=application.parse(req.body)}finally{req.body=undefined}
    if(input.expectedMember!==user.member_id)throw new AppError(409,"登录账号已切换，请核对后重新提交。")
    const {name,registration,kind,evidence,materials:m}=input
    safeContent(name,true)
    safeContent(evidence)
    if(name.length<2||evidence.length<8)throw new AppError(400,"请填写完整的企业全称和核验说明。")
    if(m.delegated!==!!m.authorization||!m.delegated&&m.representative!==m.agent)
      throw new AppError(400,"委托经办需上传企业授权书。")
    const prior=await enterpriseCase(db,user.member_id)
    if(prior&&["approved","pending"].includes(prior.stage))throw new AppError(409,"已有企业认证或待审核申请。")
    const id=randomUUID(),key=materialKey(env)
    let sealed:string
    try{
      const {settings}=await configuration(db)
      const context={member:user.member_id,session:req.session.sessionId,prior:prior?.id,...companyWatermarkIdentity(settings.branding.name,env.PUBLIC_ORIGIN)}
      const [license,front,back,authorization]=await Promise.all([
        prepareDocument(key,context,"license",m.license),prepareDocument(key,context,"front",m.front),
        prepareDocument(key,context,"back",m.back),m.authorization?prepareDocument(key,context,"authorization",m.authorization):undefined
      ])
      const files=authorization?[license,front,back,authorization]:[license,front,back]
      if(new Set(files).size!==files.length)throw new AppError(400,"不同证件及正反面需分别上传。")
      sealed=seal({watermarkVersion,license,front,back,authorization,representative:m.representative,agent:m.agent,
        contact:m.contact,delegated:m.delegated,evidence,consentAt:Date.now()},id,user.member_id,key)
    }finally{key.fill(0)}
    return db.transaction(async tx=>{
      const active=await requireMember(tx,req,user.member_id)
      await tx.rows("SELECT member_id FROM members WHERE member_id=?"+lock,[active.member_id])
      const [exists]=await tx.rows("SELECT case_id FROM enterprise_cases WHERE member_id=? AND stage IN ('approved','pending')"+lock,[user.member_id])
      if(exists)throw new AppError(409,"已有企业认证或待审核申请。")
      const now=Date.now()
      await tx.run("INSERT INTO enterprise_cases(case_id,member_id,legal_name,registration,kind,evidence,stage,created_at,updated_at,note) VALUES(?,?,?,?,?,'','pending',?,?,'')",
        [id,user.member_id,name,registration,kind,now,now])
      await tx.run("INSERT INTO company_materials(case_id,sealed,expires_at) VALUES(?,?,?)",[id,sealed,now+lifetime])
      await recordChange(tx,"前台用户","提交企业认证",id,kind)
      return {id}
    })
  })
  app.post("/api/v1/account/company/withdraw",{...guard,config:rate(6)},async req=>{
    const {id}=z.object({id:z.uuid()}).strict().parse(req.body)
    return db.transaction(async tx=>{
      const user=await requireMember(tx,req)
      const changed=await tx.run("UPDATE enterprise_cases SET stage='rejected',note=?,updated_at=?,evidence='' WHERE member_id=? AND case_id=? AND stage='pending'",["申请人已撤回，核验资料已清除。",Date.now(),user.member_id,id])
      if(!changed)throw new AppError(409,"认证状态已变更，请刷新。")
      await tx.run("DELETE FROM company_materials WHERE case_id=?",[id])
      await recordChange(tx,"前台用户","撤回企业认证",id,"")
      return {ok:true}
    })
  })
  app.get("/api/v1/ops/companies",async req=>{
    operator(req)
    const rows=await db.rows<EnterpriseCase>("SELECT "+caseFields+",c.public_id AS member,e.registration,d.expires_at AS expiresAt FROM enterprise_cases e JOIN member_cards c ON c.member_id=e.member_id LEFT JOIN company_materials d ON d.case_id=e.case_id ORDER BY CASE WHEN e.stage='pending' THEN 0 ELSE 1 END,e.created_at DESC LIMIT 500")
    return rows.map(row=>({...row,expiresAt:Number(row.expiresAt)||undefined}))
  })
  app.post("/api/v1/ops/companies/materials",{...guard,config:rate(12),bodyLimit:512},async(req,reply)=>{
    const actor=operator(req)
    const {id}=z.object({id:z.uuid()}).strict().parse(req.body)
    reply.header("Cache-Control","private, no-store")
    const result=await db.transaction(async tx=>{
      const [item]=await tx.rows("SELECT e.member_id,d.sealed FROM enterprise_cases e JOIN company_materials d ON e.case_id=d.case_id WHERE e.case_id=? AND e.stage='pending' AND d.expires_at>?"+lock,[id,Date.now()])
      if(!item)throw new AppError(404,"认证资料已清除或未提交。")
      if(item.member_id===req.session.operatorMember||item.member_id===req.session.memberId)throw new AppError(403,"不能审核自己的认证申请。")
      const key=materialKey(env)
      try{
        const {watermarkVersion:storedVersion,...data}=open(String(item.sealed),id,String(item.member_id),key)
        if((storedVersion??0)<watermarkVersion){
          const {settings}=await configuration(tx)
          const identity=companyWatermarkIdentity(settings.branding.name,env.PUBLIC_ORIGIN)
          for(const field of ["license","front","back","authorization"] as const){
            const image=data[field]
            if(image)data[field]=await watermarkCompanyDocument(image,identity.brand,identity.domain)
          }
          const marked=seal({...data,watermarkVersion},id,String(item.member_id),key)
          await tx.run("UPDATE company_materials SET sealed=? WHERE case_id=?",[marked,id])
        }
        await recordChange(tx,actor,"查看企业认证资料",id,"")
        return data
      }finally{key.fill(0)}
    })
    req.session.companyRead={id,actor,at:Date.now()}
    return result
  })
  app.post("/api/v1/ops/companies",{...guard,config:rate(60)},async req=>{
    const actor=operator(req)
    const {id,stage,note}=z.object({id:z.uuid(),stage:z.enum(["approved","rejected","revoked"]),note:visibleText(450)}).strict().parse(req.body)
    safeContent(note,true)
    return db.transaction(async tx=>{
      const [item]=await tx.rows("SELECT e.member_id,e.kind,e.registration,e.stage,m.enabled FROM enterprise_cases e JOIN members m ON m.member_id=e.member_id WHERE e.case_id=?"+lock,[id])
      if(!item||item.stage!==(stage==="revoked"?"approved":"pending")||stage==="approved"&&!item.enabled)throw new AppError(409,"认证状态已变更，请刷新。")
      if(item.member_id===req.session.operatorMember||item.member_id===req.session.memberId)throw new AppError(403,"不能审核自己的认证申请。")
      if(stage==="approved"){
        const read=req.session.companyRead
        const [available]=await tx.rows("SELECT case_id FROM company_materials WHERE case_id=? AND expires_at>?"+lock,[id,Date.now()])
        if(!available||!read||read.id!==id||read.actor!==actor||Date.now()-read.at>900000)throw new AppError(409,"请先核验本次申请的有效证件资料。")
        await tx.run("INSERT INTO enterprise_owners(member_id,registration,case_id) VALUES(?,?,?)",[item.member_id,item.registration,id])
        if(item.kind==="merchant")await assignMerchantName(tx,String(item.member_id))
      }
      if(stage==="revoked")await tx.run("DELETE FROM enterprise_owners WHERE case_id=?",[id])
      await tx.run("UPDATE enterprise_cases SET stage=?,note=?,updated_at=?,evidence='' WHERE case_id=?",[stage,note,Date.now(),id])
      await tx.run("DELETE FROM company_materials WHERE case_id=?",[id])
      delete req.session.companyRead
      await recordChange(tx,actor,"审核企业认证",id,stage)
      const title=(item.kind==="merchant"?"商家认证":"企业认证")+(stage==="approved"?"已通过":stage==="revoked"?"已撤销":"未通过")
      await notifyMember(tx,String(item.member_id),"company",title,note||title,"account/company")
      return {ok:true}
    })
  })
}
