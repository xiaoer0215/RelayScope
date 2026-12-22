export const contactKinds=["qq","wechat","telegram","discord","email","ticket"] as const
export type ContactKind=typeof contactKinds[number]
export type Contacts=Partial<Record<ContactKind,string>>
export const contactLabels={qq:"QQ",wechat:"微信",telegram:"Telegram",discord:"Discord",email:"邮箱",ticket:"工单"}
export const contactLimits={qq:12,wechat:32,telegram:88,discord:128,email:254,ticket:320}
export const contactFormat="请核对客服账号、邮箱或链接。工单仅支持公开的 HTTPS 地址。"

export function normalizedContact(key:ContactKind,raw:string){
  const value=raw.trim()
  if(!value||value.length>contactLimits[key]||/[\s\\\p{Cc}\p{Cf}]/u.test(value))return
  if(key==="qq")return /^[1-9]\d{4,11}$/.test(value)?value:undefined
  if(key==="wechat")return /^[\w-]{5,32}$/.test(value)?value:undefined
  if(key==="telegram"){
    const user=/^(?:@|(?:https?:\/\/)?(?:t\.me|telegram\.me)\/)?([a-z0-9][a-z0-9_]{3,31})\/?$/i.exec(value)
    return user?"@"+user[1]:undefined
  }
  if(key==="email"){
    const mail=/^([a-z0-9_+.-]{1,64})@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/i.exec(value)
    return mail&&!/(?:^\.|\.\.|\.$)/.test(mail[1])?mail[1]+"@"+mail[2].toLowerCase():undefined
  }
  if(key==="discord"){
    const code=/^https:\/\/(?:discord\.gg\/|(?:www\.)?discord\.com\/invite\/)([a-z0-9_-]{2,64})\/?$/i.exec(value)
    return code?"https://discord.gg/"+code[1]:undefined
  }
  if(!/^https:\/\//i.test(value)||/[?#@]/.test(value))return
  try{
    const url=new URL(value)
    if(url.username||url.password||url.port||url.href.length>contactLimits.ticket||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname)||
      /\.(?:local|localhost|internal|lan|home|arpa|invalid|onion)$/.test(url.hostname))return
    return url.href
  }catch{return}
}

export function contactLink(key:ContactKind,value:string){
  const normalized=normalizedContact(key,value)
  if(!normalized)return
  if(key==="telegram")return "https://t.me/"+normalized.slice(1)
  if(key==="email")return "mailto:"+normalized
  if(key==="discord"||key==="ticket")return normalized
}
