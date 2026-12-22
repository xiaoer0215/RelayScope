import {z} from "zod"
import {contactKinds,normalizedContact,contactFormat,type Contacts} from "../src/contact.ts"

export const publicContacts=z.partialRecord(z.enum(contactKinds),z.string().trim().max(320)).transform((raw,ctx)=>{
  const normalized:Contacts={}
  for(const key of contactKinds){
    if(!raw[key])continue
    const value=normalizedContact(key,raw[key])
    if(!value)ctx.addIssue({code:"custom",path:[key],message:contactFormat})
    else normalized[key]=value
  }
  return normalized
})
