import test from "node:test"
import assert from "node:assert/strict"
import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto"
import sharp from "sharp"
import {admin,instance,member} from "./support.mjs"
import {configuration} from "../server/repository.ts"
import {companyWatermarkIdentity} from "../server/company-watermark-identity.ts"
import {cleanImage} from "../server/member-media.ts"

const images=["license","front","back","authorization"]
const photos={
  license:[1000,680,"#ffffff"],front:[360,220,"#fbfcfe"],
  back:[590,860,"#fefcf9"],authorization:[1600,180,"#111111"]
}

test("企业认证水印身份只使用已验证的站名和 PUBLIC_ORIGIN 域名，异常输入安全回退",()=>{
  assert.deepEqual(companyWatermarkIdentity(" UoCode ","https://www.uocode.com"),{brand:"UoCode",domain:"www.uocode.com"})
  assert.deepEqual(companyWatermarkIdentity("<script>","https://www.uocode.com/path"),{brand:"本站",domain:"平台域名未配置"})
  assert.deepEqual(companyWatermarkIdentity("x".repeat(37),"javascript:alert(1)"),{brand:"本站",domain:"平台域名未配置"})
  const longDomain=["a".repeat(63),"b".repeat(63),"c".repeat(63),"d".repeat(61)].join(".")
  assert.equal(companyWatermarkIdentity("中转服务平台名称甲乙丙丁戊己庚辛壬癸".slice(0,36),"https://"+longDomain).domain,longDomain)
})
async function companyApplication(user){
  const files={}
  for(const [key,[width,height,background]] of Object.entries(photos)){
    const sheet=await sharp({create:{width,height,channels:3,background}}).png().toBuffer()
    files[key]="data:image/png;base64,"+sheet.toString("base64")
  }
  return {name:"示例企业",registration:"SAMPLE12345",kind:"enterprise",expectedMember:(await user("account")).member.id,
    evidence:"用于本地核验的合成样图。",materials:{...files,representative:"模拟人员",agent:"测试经办",delegated:true,contact:"qa@example.org",consent:true}}
}

// Inspect the test fixture's encrypted payload as a whole: no clean image may be
// retained in a secondary field while the API returns only watermarked copies.
function storedMaterials(sealed,env,id,member){
  const bytes=Buffer.from(sealed,"base64")
  const cipher=createDecipheriv("aes-256-gcm",Buffer.from(env.COMPANY_KEY,"hex"),bytes.subarray(0,12))
  cipher.setAAD(Buffer.from("relayscope/company/v1/"+id+"/"+member))
  cipher.setAuthTag(bytes.subarray(12,28))
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString("utf8"))
}

test("四类证件仅保存带水印副本，长站名、深浅底和宽幅图片均有完整可见的斜纹和底栏",async t=>{
  const {app,db,env}=await instance(t,"live","marked_docs")
  const user=await member(app,"DocumentReader")
  const reviewer=await admin(app)
  const {settings}=await configuration(db)
  await reviewer("ops/branding",{...settings.branding,name:"中转站人工智能企业网络服务评测数据综合监控与渠道管理中心测试品牌甲乙丙丁".slice(0,36)})
  const payload=await companyApplication(user)
  const result=await user("account/company",payload)
  const [row]=await db.rows("SELECT sealed FROM company_materials WHERE case_id=?",[result.id])
  const stored=storedMaterials(row.sealed,env,result.id,payload.expectedMember)
  const marked=await reviewer("ops/companies/materials",result)
  assert.equal(marked.watermarkVersion,undefined)
  for(const key of images){
    const original=payload.materials[key]
    assert.equal(stored[key],marked[key])
    assert.ok(!JSON.stringify(stored).includes(original.split(",")[1]))
    assert.ok(!JSON.stringify(stored).includes(await cleanImage(original)))
    const [w,h]=photos[key]
    const {data:pixels,info}=await sharp(Buffer.from(marked[key],"base64")).greyscale().raw().toBuffer({resolveWithObject:true})
    assert.equal(info.width,w)
    assert.ok(info.height>h,"footer must stay outside the scanned document")
    const body=pixels.subarray(0,w*h),footer=pixels.subarray(w*h)
    const diagonal=key==="authorization"?body.filter(x=>x>65):body.filter(x=>x<208)
    assert.ok(diagonal.length>500,"watermark must be visible on "+key)
    const rows=[]
    for(let y=0;y<footer.length/w;y++){
      const row=footer.subarray(y*w,(y+1)*w)
      assert.ok(row[0]<80&&row[w-1]<80,"no footer text may touch either edge")
      if(row.filter(x=>x>180).length>5)rows.push(y)
    }
    assert.ok(rows.length>18,"long brand and restriction must wrap across lines")
    assert.ok(rows.at(0)>3&&rows.at(-1)<footer.length/w-4)
    const decoded=await sharp(Buffer.from(marked[key],"base64")).metadata()
    assert.equal(decoded.hasAlpha,false)
    assert.equal(decoded.exif,undefined)
  }
  assert.deepEqual(await reviewer("ops/companies/materials",result),marked)
  await user("account/company/withdraw",result)
  assert.equal((await db.rows("SELECT case_id FROM company_materials")).length,0)
})

test("企业证件上传支持 3 MiB PNG 的完整 JSON 请求，超限时拒绝",async t=>{
  const {app}=await instance(t,"live","company_large")
  const user=await member(app,"DocumentSize")
  const expectedMember=(await user("account")).member.id
  const png=await sharp({create:{width:1024,height:768,channels:3,background:"#fff"}}).png({compressionLevel:0}).toBuffer()
  assert.ok(png.length>2*1024*1024&&png.length<3*1024*1024)
  const preview=await user("account/company/preview",{expectedMember,field:"license",materials:"data:image/png;base64,"+png.toString("base64")})
  assert.equal((await sharp(Buffer.from(preview.image,"base64")).metadata()).format,"webp")
  const over=Buffer.alloc(3*1024*1024+1)
  png.copy(over)
  await user("account/company/preview",{expectedMember,field:"back",materials:"data:image/png;base64,"+over.toString("base64")},413)
})


test("上传预览只返回临时水印副本，正式提交复用同一字节且预览阶段不落库",async t=>{
  const {app,db,env}=await instance(t,"live","company_preview",{PUBLIC_ORIGIN:"https://www.uocode.com"})
  const user=await member(app,"PreviewDocuments")
  const payload=await companyApplication(user)
  const preview=await user("account/company/preview",{
    expectedMember:payload.expectedMember,field:"license",materials:payload.materials.license
  })
  assert.equal((await db.rows("SELECT case_id FROM company_materials")).length,0)
  assert.match(preview.image,/^[A-Za-z0-9+/]+=*$/)
  assert.notEqual(preview.image,payload.materials.license.split(",")[1])
  const submitted={...payload,materials:{...payload.materials,license:preview}}
  const {settings}=await configuration(db)
  const originalBrand=settings.branding.name
  settings.branding.name="Another brand"
  await db.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify(settings)])
  await user("account/company",submitted,409)
  settings.branding.name=originalBrand
  await db.run("UPDATE app_config SET settings=? WHERE config_id=1",[JSON.stringify(settings)])
  const result=await user("account/company",submitted)
  const [row]=await db.rows("SELECT sealed FROM company_materials WHERE case_id=?",[result.id])
  const stored=storedMaterials(row.sealed,env,result.id,payload.expectedMember)
  assert.equal(stored.license,preview.image)
  const reviewer=await admin(app)
  const reviewed=await reviewer("ops/companies/materials",result)
  assert.equal(reviewed.license,preview.image)
  await user("account/company/withdraw",result)
  await user("account/company",submitted,409)
})

test("旧申请在授权查看时只升级一次，未授权请求不读取或更新材料，审核后清除",async t=>{
  const {app,db,env}=await instance(t,"live","old_marked_docs")
  const user=await member(app,"OldDocumentReader")
  const reviewer=await admin(app)
  const payload=await companyApplication(user)
  const result=await user("account/company",payload)
  const memberId=payload.expectedMember
  const key=Buffer.from(env.COMPANY_KEY,"hex")
  const legacy={...payload.materials,evidence:payload.evidence,consentAt:Date.now()}
  delete legacy.consent
  for(const name of images)legacy[name]=await cleanImage(legacy[name])
  for(const version of [undefined,1]){
    const iv=randomBytes(12)
    const cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(Buffer.from("relayscope/company/v1/"+result.id+"/"+memberId))
    const encrypted=Buffer.concat([cipher.update(JSON.stringify({...legacy,watermarkVersion:version})),cipher.final()])
    const sealed=Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64")
    await db.run("UPDATE company_materials SET sealed=? WHERE case_id=?",[sealed,result.id])
    const getStored=async()=>(await db.rows("SELECT sealed FROM company_materials WHERE case_id=?",[result.id]))[0].sealed
    await user("ops/companies/materials",result,401)
    assert.ok(await getStored()===sealed)
    const reviewed=await reviewer("ops/companies/materials",result)
    const changed=await getStored()
    assert.ok(changed!==sealed)
    const updated=storedMaterials(changed,env,result.id,memberId)
    assert.equal(reviewed.contact,legacy.contact)
    for(const name of images){
      assert.ok(reviewed[name]!==legacy[name])
      assert.equal(updated[name],reviewed[name])
    }
    assert.deepEqual(await reviewer("ops/companies/materials",result),reviewed)
    assert.ok(await getStored()===changed)
  }
  await reviewer("ops/companies",{...result,stage:"approved",note:"测试审核完成。"})
  assert.equal((await user("account")).messages.filter(row=>row.href==="account/company").length,1)
  await reviewer("ops/companies/materials",result,404)
  assert.equal((await db.rows("SELECT case_id FROM company_materials")).length,0)
})
