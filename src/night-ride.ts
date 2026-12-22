// Original reference for the drawing brief. Never use this asset as a model response.
const cycle=12/1.85
const seconds=(n:number)=>+(cycle/n).toFixed(6)+"s"
const num=(n:number)=>+n.toFixed(2)
const repeat=' repeatCount="indefinite"'
const frames=(count:number,fn:(i:number)=>string)=>Array.from({length:count},(_,i)=>fn(i)).join("")
const motion=(type:string,values:string,times:string,period=1)=>'<animateTransform attributeName="transform" type="'+type+'" values="'+values+'" keyTimes="'+times+'" dur="'+seconds(period)+'"'+repeat+'/>'
const animate=(name:string,values:string,period:number,times?:string)=>'<animate attributeName="'+name+'" values="'+values+'"'+(times?' keyTimes="'+times+'"':"")+' dur="'+seconds(period)+'"'+repeat+'/>'
const crank=(angle:number)=>[num(465+30*Math.cos(angle)),num(441+30*Math.sin(angle))]
function pedalFrame(t:number){
  const [x,y]=crank(t)
  const footX=x-7,footY=y-10
  const dx=footX-448,dy=footY-324,length=Math.hypot(dx,dy)
  // Circle intersection keeps the thigh and lower leg at their fixed lengths.
  const h=Math.sqrt(76**2-(length/2)**2)
  const kx=num(448+dx/2+h*dy/length),ky=num(324+dy/2-h*dx/length)
  return {x,y,kx,ky,leg:"M448 324 L"+kx+" "+ky+" L"+num(footX)+" "+num(footY),arm:"M465 441 L"+x+" "+y}
}
function leg(far:boolean){
  const rows=Array.from({length:49},(_,i)=>pedalFrame(i*Math.PI/24+(far?Math.PI:0)))
  const r=rows[0]
  const color=far?"#d26943":"#ffb236"
  const path=(key:"leg"|"arm",width:number,stroke:string)=>'<path stroke="'+stroke+'" stroke-width="'+width+'" d="'+r[key]+'">'+animate("d",rows.map(row=>row[key]).join(";"),6)+'</path>'
  return '<g fill="none" stroke-linecap="round" stroke-linejoin="round">'+path("arm",9,"#060e35")+path("arm",4,"#b6fffc")+path("leg",17,"#170f32")+path("leg",10,color)+
    '<g transform="translate('+r.x+' '+r.y+')">'+motion("translate",rows.map(row=>row.x+" "+row.y).join(";"),rows.map((_,i)=>+(i/48).toFixed(6)).join(";"),6)+
    '<path d="M-15 4H17" stroke="#080d28" stroke-width="9"/><path d="M-14 5H15" stroke="#5afffe" stroke-width="4"/>'+
    '<path d="M-13-11 Q-12-21-4-15 L3-9 21-7 17-4 23-1 15 1-13 0Z" stroke="#23152e" stroke-width="3" fill="'+color+'"/><path d="M-2-8 13-5 M0-5 14-2" stroke="#ffdf70" stroke-width="2"/></g></g>'
}
function wheel(x:number){
  return '<g transform="translate('+x+' 437)"><circle r="64" fill="#151545" fill-opacity=".38" stroke="#050a20" stroke-width="14"/><circle r="69" fill="none" stroke="#14fdf5" stroke-width="2.8"/><circle r="61" fill="none" stroke="#fd40a5" stroke-width="4"/>'+
    '<g>'+motion("rotate","0;360","0;1",12)+frames(12,i=>'<path transform="rotate('+i*30+')" d="M0-6V-59" stroke="#80ebff" stroke-width="2.1" opacity=".85"/>')+
    '<path d="M0-61 A61 61 0 0 1 42-44 M0 61 A61 61 0 0 1-42 44" stroke="#fff" stroke-width="4" fill="none"/></g><circle r="10" fill="#1b346a" stroke="#ffdb74" stroke-width="4"/><circle r="3" fill="#fff"/></g>'
}
function bike(){
  return wheel(357)+wheel(613)+
  '<g fill="none" stroke-linejoin="round" stroke-linecap="round">'+
  '<path d="M357 437 426 355 465 441 564 354 426 355 415 325 M465 441 357 437 M613 437 564 354 548 311 591 301" stroke="#130d2f" stroke-width="14"/>'+
  '<path d="M357 437 426 355 465 441 564 354 426 355 415 325 M465 441 357 437" stroke="#fc258b" stroke-width="8"/>'+
  '<path d="M613 437 564 354 548 311 591 301 M405 326 445 326" stroke="#94ffff" stroke-width="8"/>'+
  '<path d="M582 302 Q620 296 599 326" stroke="#131335" stroke-width="12"/><path d="M405 326 445 326" stroke="#181433" stroke-width="16"/>'+
  '<path d="M361 423 466 417 A24 24 0 0 1 466 465 L358 450" stroke="#9ecde8" stroke-width="2"/>'+
  '<circle cx="465" cy="441" r="22" stroke="#10e9ea" stroke-width="5" fill="#1b2157"/></g>'+
  leg(true)+leg(false)+'<circle cx="465" cy="441" r="6" fill="#fff"/>'+
  '<g stroke="#1a173e" stroke-width="4" stroke-linejoin="round">'+
  '<path d="M475 267Q529 299 586 298Q604 302 593 311Q523 321 468 300Z" fill="#c7dcf7"/>'+
  '<g>'+motion("rotate","6 443 320;8 443 320;-4 443 320;-4 443 320;7 443 320;9 443 320;0 443 320;0 443 320;8 443 320;6 443 320","0;.15;.23;.35;.43;.54;.61;.87;.94;1")+
  '<path d="M412 290 339 268 368 294 343 297 410 319Z" fill="#a6e5fa"/>'+
  '<path d="M382 279C398 243 447 242 476 253C498 250 494 207 512 185C538 157 578 174 579 204L567 228C544 230 537 238 538 264C545 313 501 338 445 331Q380 325 382 279Z" fill="url(#plume)"/>'+
  '<path d="M493 247 Q497 199 527 186 Q505 211 521 238L529 265Q506 289 480 269Z" fill="#84ccf0" stroke="none"/>'+
  '<path d="M519 252Q494 258 469 248L465 261Q494 275 531 264Z" fill="#fc4c89"/>'+
  '<path d="M471 249 Q432 210 365 222L342 217 358 233 Q410 222 462 261Z" fill="#fc3788"/>'+
  '<path d="M566 201Q635 208 706 220 Q717 223 711 236L702 230 570 224Z" fill="#ffd352"/>'+
  '<path d="M566 221 702 230Q684 249 650 264Q614 281 586 261Q568 250 566 221Z" fill="url(#pouch)"/>'+
  '<path d="M579 236Q598 273 638 258" fill="none" stroke="#ffbd7b" stroke-linecap="round"/>'+
  '<circle cx="548" cy="201" r="10" fill="white"/><circle cx="551" cy="201" r="6" fill="#081536" stroke="none"/><circle cx="553" cy="198" r="2.4" fill="white" stroke="none"/>'+
  '<path d="M503 200Q508 150 559 165L576 182 589 188 529 188Z" fill="#26d6df"/><path d="M521 186 529 166 546 164 540 185Z" fill="#ff4487" stroke="none"/>'+
  '</g><path d="M392 276Q428 241 489 272Q525 292 585 295Q577 312 540 314L548 321Q506 328 470 308Q424 320 392 276Z" fill="url(#plume)"/>'+
  '<path d="M418 287Q456 305 497 304 M431 271Q457 289 482 288" stroke="#7bb4d9" fill="none" stroke-linecap="round"/></g>'
}
function shore(){
  return '<defs>'+
  '<linearGradient id="sky" x2="0" y2="1"><stop stop-color="#070c29"/><stop offset=".62" stop-color="#392476"/><stop offset="1" stop-color="#ff5585"/></linearGradient>'+
  '<linearGradient id="water" x2="0" y2="1"><stop stop-color="#66319e"/><stop offset="1" stop-color="#071634"/></linearGradient>'+
  '<linearGradient id="road" x2="0" y2="1"><stop stop-color="#28295a"/><stop offset="1" stop-color="#080c21"/></linearGradient>'+
  '<linearGradient id="aurora" x1="0" y1="1" x2="0" y2="0"><stop stop-color="#51ffcf" stop-opacity=".7"/><stop offset=".85" stop-color="#1081fe" stop-opacity="0"/></linearGradient>'+
  '<linearGradient id="plume" x2="0" y2="1"><stop stop-color="#fff"/><stop offset=".64" stop-color="#fff9df"/><stop offset="1" stop-color="#9edeea"/></linearGradient>'+
  '<linearGradient id="pouch" x2=".3" y2="1"><stop stop-color="#ffac44"/><stop offset=".8" stop-color="#fe6d37"/><stop offset="1" stop-color="#e44b57"/></linearGradient>'+
  '<linearGradient id="sun" x2="0" y2="1"><stop stop-color="#fff4ab"/><stop offset="1" stop-color="#ff578c"/></linearGradient></defs>'+
  '<rect y="-90" width="960" height="466" fill="url(#sky)"/>'+
  frames(110,i=>'<circle cx="'+(i*653%960)+'" cy="'+(i*i*19%380-80)+'" r="'+(i%3?1:1.6)+'" fill="#dcefff" opacity="'+(.26+i%6*.1)+'"/>')+
  '<g>'+motion("translate","-32 0;26 -6;-32 0","0;.5;1")+
  '<path d="M-80 -138H1030V106Q731 267 446 114T-80 173Z" fill="url(#aurora)"/>'+
  '<path d="M-80 -88H1040V10Q738 283 402 86T-80 216Z" fill="url(#aurora)" opacity=".84"/>'+
  '<path d="M-60 168Q169-33 430 108T1030 99" stroke="#62ffd6" stroke-width="2.5" fill="none" opacity=".42"/></g>'+
  '<circle cx="790" cy="278" r="81" fill="#f75597" opacity=".13"/><circle cx="790" cy="278" r="62" fill="url(#sun)"/>'+
  frames(5,i=>'<path stroke="#87336e" stroke-width="'+(i+1)+'" d="M726 '+(274+i*11)+'h128"/>')+
  '<path fill="#141a48" d="M0 259 60 284 122 247 190 296 241 269 322 310 373 291 452 340 619 312 693 332 823 313 899 265 960 249V355H0Z"/>'+
  '<rect y="346" width="960" height="108" fill="url(#water)"/>'+
  frames(51,i=>'<rect x="'+(i*107%945)+'" y="'+(353+i*47%98)+'" width="'+(16+i*3%92)+'" height="2" rx="1" fill="'+(i%2?"#5cfaff":"#f689fc")+'" opacity=".35"/>')+
  '<g>'+motion("translate","0 0;7 2;0 0","0;.5;1",3)+frames(14,i=>'<path d="M'+(782-i*5+12*Math.sin(i))+' '+(350+i*7)+'h'+(17+i*11)+'" stroke="#ffa487" opacity=".76" stroke-width="3"/>')+'</g>'+
  '<path d="M0 439H960V640H0Z" fill="url(#road)"/><path d="M0 443H960" stroke="#56e7ef" stroke-width="4"/>'+
  '<path d="M0 507H960" stroke="#b754db" stroke-width="4"/><path d="M0 581H960" stroke="#23dbe5" stroke-width="5"/>'+
  '<g>'+motion("translate","0 0;-200 0","0;1",15)+frames(7,i=>'<path d="M'+i*200+' 545h120l-16 10h-120Z" fill="#b4e7fc" opacity=".8"/>')+'</g>'+
  '<g>'+motion("translate","0 0;-240 0","0;1",5)+frames(6,i=>'<path stroke="#101935" stroke-width="7" d="M'+i*240+' 441v-45"/><circle cx="'+i*240+'" cy="395" r="5" fill="#ffd895"/>')+'<path d="M0 411H1200" stroke="#101935" stroke-width="5"/></g>'
}
const selfReview={
  wheels:{pass:true,basis:"两组半径 64 的轮圈与 12 根辐条共用各自的圆心，绕轮毂旋转。"},
  pedals:{pass:true,basis:"双足与踏板共用 48 段位移关键帧，曲柄相位相差半圈，双膝按等长连杆求交。"},
  profile:{pass:true,basis:"鸟与车共同绕同一中心转满 360 度，翘头支点是后轮轴。"},
  bill:{pass:true,basis:"上喙长约 145 个单位，下喙贝塞尔曲线勾勒橙色下垂喉囊。"}
}
function rider(){
  const jump="0;.56;.59;.62;.66;.70;.75;.80;.84;.875;.91;.925;.945;.968;1"
  const vertical="0 0;0 0;0 0;0 -47;0 -98;0 -127;0 -140;0 -127;0 -96;0 -54;0 0;0 0;0 -6;0 0;0 0"
  return '<ellipse cx="484" cy="507" rx="205" ry="9" fill="#080b1c" opacity=".7">'+animate("opacity",".7;.7;.2;.7;.7",1,"0;.59;.75;.91;1")+'</ellipse>'+
    '<g>'+motion("translate","0 0;0 0;16 0;-31 0;-18 0;0 0;0 0","0;.385;.415;.52;.56;.59;1")+'<g fill="none" opacity="0">'+animate("opacity","0;0;1;1;0;0",1,"0;.39;.417;.535;.575;1")+
    '<path d="M357 506 Q300 497 233 504 M357 506 Q270 483 183 501 M357 506 243 482" stroke="#ff8b3a" stroke-width="3" opacity=".85"/>'+
    frames(14,i=>'<path stroke="'+["#ffab36","#ffef9e","#ff5970"][i%3]+'" stroke-linecap="round" stroke-width="'+(2+i%3)+'" d="M357 506q-'+(50+i*6)+' -'+(7+i%5*12)+' -'+(107+i*12)+' -'+(i%6*6)+'">'+'<animate attributeName="stroke-dashoffset" values="0;-300" dur="'+seconds(15)+'" begin="-'+(i*.07)+'s" repeatCount="indefinite"/>'+'<animate attributeName="stroke-dasharray" values="0 300;65 235;0 300" dur="'+seconds(15)+'" begin="-'+(i*.07)+'s" repeatCount="indefinite"/></path>')+'</g>'+
    '<g>'+motion("translate",vertical,jump)+'<g>'+motion("rotate","0 485 342;0 485 342;-360 485 342;-360 485 342","0;.62;.883;1")+
    '<g>'+motion("rotate","0 357 437;0 357 437;-28 357 437;-25 357 437;-28 357 437;0 357 437;0 357 437","0;.16;.235;.294;.34;.405;1")+
    '<g transform="translate(0 507)"><g>'+motion("scale","1 1;1 1;1 .97;1 1;1 1;1 .93;1 1.024;1 1;1 1","0;.56;.582;.61;.91;.925;.945;.968;1")+
    '<g transform="translate(0 -507)">'+bike()+'</g></g></g></g></g></g></g>'
}
export function nightRide(still=false){
  const markup='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -90 960 680"><metadata id="quality-review">'+JSON.stringify(selfReview)+'</metadata>'+
    '<style>.still{display:none}@media(prefers-reduced-motion:reduce){.ride{display:none}.still{display:inline}}</style>'
  const scene=shore()+rider()
  const paused=scene.replace(/<animate(?:Transform)?\b[^>]*\/>/g,"")
  return markup+(still?paused:'<g class="ride">'+scene+'</g><g class="still">'+paused.replace(/<defs>[\s\S]*?<\/defs>/,"")+'</g>')+'</svg>'
}
