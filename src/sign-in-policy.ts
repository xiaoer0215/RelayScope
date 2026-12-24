export const identityProviders=["github","google","linuxdo","telegram"] as const
export type IdentityProvider=typeof identityProviders[number]
export const providerNames={github:"GitHub",google:"Google",linuxdo:"LINUX DO",telegram:"Telegram"}
export type LoginConnection={provider:IdentityProvider,enabled:boolean,linkedAt:number|null,canUnlink:boolean}
export type LoginConnections={memberId:string,reauthenticate:boolean,passwordSet:boolean,providers:LoginConnection[]}
export const challengeActions=["register","login","reset","verify","pelican"] as const
export type ChallengeAction=typeof challengeActions[number]
export type ReadChallenge=(siteKey:string,action:ChallengeAction)=>string|null|undefined
export type MailPurpose="register"|"login"|"reset"|"bind"
export type AuthOptions={
  mail:boolean
  emailRegistration:boolean
  providers:IdentityProvider[]
  turnstile?:{siteKey:string,actions:ChallengeAction[]}
}
export type AuthPanel={
  revision:number
  emailRegistration:boolean
  keyReady:boolean
  origin:string
  mail:{enabled:boolean,host:string,port:number,secure:boolean,user:string,from:string,hasPassword:boolean}
  providers:Record<IdentityProvider,{enabled:boolean,clientId:string,hasSecret:boolean}>
  turnstile:{enabled:boolean,siteKey:string,hasSecret:boolean,actions:ChallengeAction[]}
}
export const callbackPath=(provider:IdentityProvider)=>"/api/v1/account/oauth/callback/"+provider

export function protectedActions(path:string,payload:unknown):ChallengeAction[]{
  const body=payload&&typeof payload==="object"?payload as {purpose?:string,pelican?:boolean,intent?:string,entry?:string}:{}
  switch(path){
    case "account/register":return ["register"]
    case "account/login":case "account/email/login":return ["login"]
    // A first social sign-in can create an account. Linking an existing account never does.
    case "account/oauth/start":
      if(body.intent==="link"||body.intent==="confirm")return ["login"]
      return body.entry==="register"?["register","login"]:["login","register"]
    case "account/password/reset":return ["reset"]
    case "account/email/request":
      return body.purpose==="register"||body.purpose==="login"||body.purpose==="reset"?[body.purpose]:[]
    case "verification":case "verification/jobs":case "verification/custom":
      return body.pelican===true?["verify","pelican"]:["verify"]
    case "verification/pelican":case "account/pelican":case "ops/pelican":return ["pelican"]
    default:return []
  }
}
