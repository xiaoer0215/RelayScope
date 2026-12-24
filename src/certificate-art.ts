import {waiverExplanation,waiverTitle} from "./gpt-waiver-note"
import {rideVerdicts} from "./pelican-review"
import qrcode from "qrcode-generator"
import {brandName,tr} from "./i18n"
import {byId,protocols} from "./data"
import {reportOutcome,outcomeTone} from "./report-rating"
import {scheduledPresetLabels} from "./verification-plan"
import {displayVerdicts as verdicts,type CheckResult,type DetectorStatus} from "./verification"
import {auditFindings,coverageNote,injectionNote,prefixMessage,scoreLabel,tokenizerNote,toolConclusion} from "./report-findings"
import {formatWeight} from "./identity-samples"
import {timestamp} from "./api"
import {measuredTokens,missingTokenizerUsage} from "./usage"

export function certificateConclusion(r:CheckResult){
  return tr(verdicts[reportOutcome(r)])+" · "+scoreLabel(r)+" "+(r.score??"—")+"/100"+(r.details.gptWaiver?" · "+tr("指纹免扣"):"")
}
export function certificateEvidence(r:CheckResult){
  const n=r.evidence.numeric
  const rows=[tr(r.details.reason)]
  if(r.details.gptWaiver&&n?.candidates[0]){
    rows.push(waiverTitle(r.details.gptWaiver)+" · "+tr("指纹免扣"),
      waiverExplanation(r.details.gptWaiver,n.candidates[0].id,n.candidates[1]?.id,n.targetWeight))
  }
  if(r.details.skippedSections?.length)rows.push(coverageNote(r.details)+" "+r.details.skippedSections.map(name=>tr(name)).join(" · "))
  if(r.evidence.preset)rows.unshift(tr(scheduledPresetLabels[r.evidence.preset]))
  if(n?.usedSamples&&n.candidates[0]){
    const stats=[tr("有效样本")+" "+n.usedSamples+" / "+n.samples.length]
    if(n.claimedReferences.length)stats.push(tr("目标参考权重")+" "+formatWeight(n.targetWeight))
    rows.push(stats.join("   ·   "),tr(n.usedSamples<n.minimumSamples?"初步候选":"最接近的型号")+"  "+n.candidates[0].label+"   "+formatWeight(n.topWeight))
  }
  return [...new Set([...rows,...auditFindings(r)])]
}
export function certificateUrl(r:CheckResult){
  const {origin,signature}=r.certificate!
  return (origin??location.origin)+"/check/"+encodeURIComponent(r.id)+"?verify="+signature
}
function escapeXml(text:string){
  return text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;")
}
export function badgeSvg(r:CheckResult){
  const outcome=outcomeTone(reportOutcome(r))
  const tone=outcome==="consistent"?"#087b55":outcome==="conflict"?"#bd362f":"#a05b0b"
  const name=brandName(),model=r.evidence.requested,score=certificateConclusion(r)
  const measure=document.createElement("canvas").getContext("2d")!
  measure.font="600 12px Arial, sans-serif"
  const fit=(raw:string,limit:number)=>{
    let value=raw
    const letters=Array.from(value)
    while(letters.length>1&&measure.measureText(value).width>limit){letters.pop();value=letters.join("")+"…"}
    return {value,width:Math.ceil(measure.measureText(value).width)}
  }
  const brand=fit(name,142),alias=fit(model,216)
  const left=brand.width+28,mid=alias.width+28,right=Math.ceil(measure.measureText(score).width)+32,width=left+mid+right
  const text=(value:string,x:number,fill:string)=>'<text x="'+x+'" y="19" fill="'+fill+'" text-anchor="middle">'+escapeXml(value)+'</text>'
  const title=escapeXml(name+" · "+model+" · "+score)
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="30" viewBox="0 0 '+width+' 30" role="img" aria-label="'+title+'"><title>'+title+'</title>'+
    '<a href="'+escapeXml(certificateUrl(r))+'" target="_blank" rel="noopener noreferrer"><rect width="100%" height="30" rx="5" fill="#233147"/>'+
    '<rect x="'+(left+mid-5)+'" width="'+(right+5)+'" height="30" rx="5" fill="'+tone+'"/><path fill="#f0f4f8" d="M'+left+' 0h'+mid+'v30H'+left+'z"/>'+
    '<g font-size="12" font-weight="600" font-family="Arial,sans-serif">'+text(brand.value,left/2,"white")+text(alias.value,left+mid/2,"#20334c")+text(score,width-right/2,"white")+'</g></a></svg>'
}
export function paintQR(canvas:HTMLCanvasElement,url:string){
  const code=qrcode(0,"M")
  code.addData(url)
  code.make()
  const side=code.getModuleCount(),step=6
  canvas.width=canvas.height=(side+8)*step
  const ctx=canvas.getContext("2d")!
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle="#141d2b"
  for(let y=0;y<side;y++)for(let x=0;x<side;x++)if(code.isDark(y,x))ctx.fillRect((x+4)*step,(y+4)*step,step,step)
}
export function paintCertificate(canvas:HTMLCanvasElement,qr:HTMLCanvasElement,r:CheckResult,dark:boolean){
  const c=r.certificate!,e=r.evidence,u=e.usage,n=e.numeric
  const issues=auditFindings(r)
  const provider=byId(r.service),group=provider?.groups.find(row=>row.id===r.group)
  const identity=[provider?.name??tr(r.custom?"自定义接口":r.service),group?.name,group&&r.custom?tr("用户自选"):""].filter(Boolean).join(" · ")
  const incomplete=u&&(u.completeRequests??u.reportedRequests)<u.totalRequests
  const actual=e.detectors?.filter(d=>d.status!=="skipped")??[]
  const matrix=actual.map<{label:string,detail:string,status:DetectorStatus|"observation",missing?:boolean}>(d=>{
    const numeric=d.id==="numeric"&&n
    const detail=numeric?n.candidates[0]&&n.usedSamples?n.candidates[0].label+" · "+formatWeight(n.topWeight):tr(n.reason):
      d.id==="tokenizer"&&e.tokenizer?tokenizerNote(e):
      d.passed!==undefined&&d.total?tr("通过 {{passed}} / {{total}} 项",{passed:d.passed,total:d.total}):tr(d.summary)
    return {label:tr(d.label),detail,status:d.status,missing:d.id==="tokenizer"&&!!missingTokenizerUsage(e.calls)}
  })
  if(!matrix.length)for(const row of r.details.items.filter(x=>x.max>0)){
    if(row.key==="injection"&&e.injection||row.key==="tools"&&e.toolCheck)continue
    matrix.push({label:tr(row.name),detail:row.points+" / "+row.max,status:row.points===row.max?"passed":"warning"})
  }
  if(e.injection){
    const legacy=r.details.items.find(item=>item.key==="injection")
    matrix.push({label:tr("注入大小"),detail:injectionNote(e.injection),
      status:!legacy?"observation":!legacy.known?"insufficient":legacy.points===legacy.max?"passed":"warning"})
  }
  else if(e.prefix?.count)matrix.push({label:tr("额外输入检测"),detail:prefixMessage(e.prefix),status:e.prefix.state==="elevated"?"warning":e.prefix.state==="normal"?"passed":"insufficient"})
  if(e.toolCheck)matrix.push({label:tr("工具调用"),detail:toolConclusion(e.toolCheck),status:e.toolCheck.state==="passed"?"passed":e.toolCheck.state==="invalid"?"failed":"insufficient"})
  if(e.pelican)matrix.push({label:tr("鹈鹕测试"),detail:tr(rideVerdicts[e.pelican.assessment?.verdict??"unknown"])+" · "+tr("实际输出")+" "+(e.pelican.call?.usage?.outputTokens??"—")+" Token",status:e.pelican.assessment?.verdict==="clear"?"passed":"warning"})
  const entries=Math.ceil(matrix.length/2)
  const ctx=canvas.getContext("2d")!
  ctx.font='500 17px "Public Sans","Microsoft YaHei",sans-serif'
  const lines:string[]=[]
  for(const line of certificateEvidence(r)){
    let current=""
    for(const word of line.match(/[^\s\u3000-\u9fff]+\s*|./gu)??[]){
      if(current&&ctx.measureText(current+word).width>610){lines.push(current.trim());current=""}
      current+=word
    }
    if(current)lines.push(current.trim())
  }
  const summaryH=Math.max(226,136+lines.length*31)
  const gridY=238+summaryH,sealY=gridY+entries*102+12,h=sealY+249
  canvas.width=2400;canvas.height=h*2
  ctx.scale(2,2)
  const base=dark?"#121e2d":"#fcfaf6",panel=dark?"#1a2a3b":"#ffffff",ink=dark?"#f2f5fa":"#192331"
  const faint=dark?"#abb9cb":"#566478",border=dark?"#405164":"#d5d7d9",copper=dark?"#e5bb79":"#9a6831"
  const green=dark?"#63d8a5":"#08794d",orange=dark?"#f4bd6c":"#9b5608",red=dark?"#ff8e89":"#b93130"
  const outcome=outcomeTone(reportOutcome(r))
  const tone=outcome==="consistent"?green:outcome==="conflict"?red:orange
  const draw=(s:string,x:number,y:number,size:number,color=ink,weight=500,width=1050,align:CanvasTextAlign="left")=>{
    ctx.fillStyle=color;ctx.textAlign=align
    ctx.font=weight+" "+size+'px "Public Sans","Microsoft YaHei",sans-serif'
    let value=s
    if(ctx.measureText(value).width>width){
      const chars=Array.from(value)
      while(chars.length&&ctx.measureText(chars.join("")+"…").width>width)chars.pop()
      value=chars.join("")+"…"
    }
    ctx.fillText(value,x,y)
  }
  const rect=(x:number,y:number,w:number,height:number,fill:string,stroke=border)=>{
    ctx.beginPath();ctx.roundRect(x,y,w,height,9);ctx.fillStyle=fill;ctx.fill();ctx.lineWidth=1;ctx.strokeStyle=stroke;ctx.stroke()
  }
  ctx.fillStyle=base;ctx.fillRect(0,0,1200,h)
  ctx.strokeStyle=copper;ctx.lineWidth=2;ctx.strokeRect(23,23,1154,h-46)
  ctx.strokeStyle=border;ctx.lineWidth=1;ctx.strokeRect(31,31,1138,h-62)
  ctx.save();ctx.translate(600,h/2);ctx.rotate(-.4);ctx.globalAlpha=.05
  for(let y=-h;y<=h;y+=80)for(let x=-1200;x<=1200;x+=325)draw(c.number,x,y,15,faint,650,310)
  ctx.restore()
  draw(brandName()+"    /    "+identity,62,76,17,copper,700,710)
  draw(tr(e.kind==="quick"?"模型能力快测凭证":"模型验真证书"),60,124,37,ink,750,710)
  const version=r.details.version.split(" / ")[0]+(e.profile?"  ·  v"+e.profile.number:"")
  draw(e.requested+"   ·   "+protocols[e.protocol].title+"   ·   "+version,62,160,17,faint,540,720)
  draw("CERTIFICATE NO.",1138,74,14,faint,650,340,"right")
  draw(c.number,1138,109,21,ink,700,355,"right")
  draw(tr("签发时间")+"   "+timestamp(c.issuedAt),1138,145,15,faint,520,350,"right")
  rect(60,186,1080,summaryH,panel)
  const arc=(start:number,length:number,color:string)=>{
    ctx.beginPath();ctx.arc(183,186+summaryH/2-8,76,start,start+length);ctx.lineWidth=11;ctx.lineCap="round";ctx.strokeStyle=color;ctx.stroke()
  }
  arc(.78*Math.PI,1.44*Math.PI,border)
  if(r.score)arc(.78*Math.PI,1.44*Math.PI*r.score/100,tone)
  draw(String(r.score??"—"),183,186+summaryH/2,52,tone,740,145,"center")
  draw("/ 100",183,218+summaryH/2,18,faint,550,130,"center")
  draw(scoreLabel(r),183,262+summaryH/2,17,faint,600,190,"center")
  draw(tr(verdicts[reportOutcome(r)])+(issues.length?"   ·   "+tr("{{count}} 处疑点",{count:issues.length}):""),303,234,26,tone,700,615)
  lines.forEach((line,i)=>draw(line,303,274+i*31,17,ink,500,610))
  const fmt=(num?:number)=>num===undefined?"—":num.toLocaleString()
  draw(tr(incomplete?"已知用量":"累计回传用量")+"  "+fmt(u?.totalTokens)+" Token    ·    "+tr("输入 Tokens")+"  "+fmt(measuredTokens(e.protocol,u))+"    ·    "+tr("输出 Tokens")+"  "+fmt(u?.outputTokens),303,186+summaryH-50,16,faint,500,625)
  draw(tr("{{count}} 次请求",{count:e.requestCount??e.formatOK.length})+"    ·    "+tr("实际耗时")+"  "+(e.durationMs?(e.durationMs/1000).toFixed(1)+" s":"—"),303,186+summaryH-23,15,faint,500,625)
  ctx.save();ctx.translate(1031,186+summaryH/2);ctx.rotate(-.15)
  for(const radius of [75,68]){ctx.strokeStyle=tone;ctx.lineWidth=radius===75?3:1;ctx.beginPath();ctx.arc(0,0,radius,0,2*Math.PI);ctx.stroke()}
  draw("RELAY SCOPE",0,-25,11,tone,700,100,"center")
  draw(tr("平台签发"),0,8,21,tone,700,119,"center")
  draw("VERIFIED RECORD",0,32,10,tone,600,108,"center")
  ctx.restore()
  draw(tr("实测证据"),62,gridY-14,21,ink,690,470)
  draw("EVIDENCE   /   "+matrix.length,1138,gridY-14,14,faint,620,350,"right")
  const labels={passed:"通过",failed:"未通过",warning:"需要复核",insufficient:"证据不足",skipped:"未检测",observation:"仅观察"}
  matrix.forEach(({label,detail,status,missing},i)=>{
    const x=i%2?608:60,y=gridY+Math.floor(i/2)*102,color=status==="observation"?faint:status==="passed"?green:status==="failed"?red:orange
    rect(x,y,532,88,panel);ctx.fillStyle=color;ctx.fillRect(x+16,y+18,4,18)
    draw(label,x+31,y+34,18,ink,650,324)
    draw(tr(missing&&status==="insufficient"?"用量不全":labels[status]),x+511,y+34,15,color,620,155,"right")
    draw(detail,x+30,y+66,16,faint,500,480)
  })
  rect(60,sealY,1080,186,panel)
  draw(tr("平台签章核验"),84,sealY+40,21,ink,680,835)
  draw("HMAC-SHA256   ·   "+c.signature,84,sealY+77,15,faint,550,840)
  draw(new URL(certificateUrl(r)).host+"   /   "+r.id,84,sealY+110,16,ink,550,830)
  draw(tr("扫码核对原报告及有效状态")+(r.expiresAt?"    ·    "+tr("公开至")+" "+timestamp(r.expiresAt):""),84,sealY+150,16,faint,500,830)
  ctx.imageSmoothingEnabled=false
  ctx.drawImage(qr,960,sealY+14,158,158)
  draw(tr("签章仅验证平台记录，无法证明上游官方身份。"),62,h-40,14,faint,500,1050)
}
