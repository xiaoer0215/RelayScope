import {useEffect,useState,type FormEvent} from "react"
import {createRoot} from "react-dom/client"
import {ArrowRight,Check,CircleAlert,Database,HardDrive,LoaderCircle,ShieldCheck} from "lucide-react"
import {useTranslation} from "react-i18next"
import {href,localizedError} from "./i18n"
import {Brand} from "./visuals"
import {LanguageMenu} from "./language-menu"
import {Input} from "./ui/input"
import {Button} from "./ui/button"

type Status={configured:boolean,needsCode:boolean,csrf:string}
type Driver="sqlite"|"mysql"

async function request<T>(path:string,csrf?:string,data?:unknown):Promise<T>{
  const response=await fetch("/api/v1/install"+path,csrf?{
    method:"POST",headers:{"Content-Type":"application/json","csrf-token":csrf},body:JSON.stringify(data)
  }:{})
  if(response.status===404){location.replace(href("ops"));throw Error()}
  const result=await response.json()
  if(!response.ok)throw Error(localizedError(result.error||"服务暂时不可用"))
  return result as T
}

function Installer(){
  const {t}=useTranslation()
  const [state,setState]=useState<Status>()
  const [driver,setDriver]=useState<Driver>("sqlite")
  const [custom,setCustom]=useState(false)
  const [ticket,setTicket]=useState("")
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState("")
  const title=t("Initial setup")
  useEffect(()=>{document.title=title+" · RelayScope"},[title])
  useEffect(()=>{
    request<Status>("").then(data=>{
      setDriver(data.configured?"mysql":"sqlite")
      setState(data)
    }).catch(()=>setError(t("Could not load the page. Retry")))
  },[t])
  const manual=driver==="mysql"&&(!state?.configured||custom)
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!state||busy)return
    const fields=new FormData(event.currentTarget)
    const field=(key:string)=>String(fields.get(key)??"")
    setError("")
    if(ticket&&field("password")!==field("confirm")){setError(t("Passwords do not match."));return}
    setBusy(true)
    try{
      if(ticket){
        await request("/finish",state.csrf,{ticket,login:field("login"),password:field("password")})
        location.replace(href("ops"))
        return
      }
      const connection=manual?{host:field("host"),port:Number(field("port")),database:field("database"),user:field("user"),password:field("dbPassword")}:undefined
      const result=await request<{ticket:string}>("/database",state.csrf,{choice:{driver,connection},code:field("code")})
      setTicket(result.ticket)
    }catch(e){
      setError(e instanceof Error&&e.message?e.message:t("Could not load the page. Retry"))
    }finally{setBusy(false)}
  }
  return <main className="min-h-dvh bg-muted/60 px-4 py-6 sm:py-12">
    <div className="mx-auto max-w-xl">
      <header className="mb-6 flex items-center justify-between gap-3"><Brand name="RelayScope"/><LanguageMenu/></header>
      <section className="rounded-md border bg-background p-5 shadow-xs sm:p-8">
        <h1 className="text-2xl">{title}</h1>
        <ol className="my-6 flex flex-wrap items-start gap-3 border-b pb-5 text-sm font-medium">
          {[t("Database"),t("Root administrator")].map((name,i)=>
            <li key={name} aria-current={i===Number(!!ticket)?"step":undefined}
              className="flex min-w-0 flex-auto items-center gap-2 text-muted-foreground aria-[current=step]:text-foreground sm:flex-1">
              <span className={"grid size-6 shrink-0 place-items-center rounded-full text-xs "+(i===Number(!!ticket)?"bg-primary text-white":i===0?"bg-emerald-50 text-emerald-700":"bg-muted")}>
                {ticket&&i===0?<Check size={15}/>:i+1}
              </span><span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
            </li>)}
        </ol>
        {!state&&!error&&<LoaderCircle className="animate-spin" aria-label={t("Loading")}/>}
        {state&&<form onSubmit={submit} className="grid gap-5" autoComplete="off">
          <fieldset disabled={busy} key={ticket||"database"} className="grid min-w-0 gap-4 text-sm [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_input]:h-10">
            {!ticket?<><div className="grid gap-3 sm:grid-cols-2">
              {(["sqlite","mysql"] as const).map(item=>{
                const Icon=item==="sqlite"?HardDrive:Database
                return <button key={item} type="button" aria-pressed={driver===item} onClick={()=>{setError("");setDriver(item)}}
                  className="flex flex-col items-stretch rounded-md border p-4 text-start transition-colors hover:bg-muted aria-pressed:border-primary aria-pressed:bg-accent/40">
                  <span className="flex items-center gap-2 font-semibold"><Icon size={18}/>{item==="sqlite"?"SQLite":"MySQL"}
                    {driver===item&&<Check className="ms-auto text-primary" size={16}/>}</span>
                  <span className="mt-1.5 block text-xs leading-5 text-muted-foreground">{item==="sqlite"?t("Local file, no server required."):t("Use a MySQL database server.")}</span>
                </button>
              })}
            </div>
            {driver==="mysql"&&state.configured&&<label className="!flex items-center gap-2"><input type="checkbox" className="!size-4 accent-primary" checked={!custom} onChange={e=>setCustom(!e.target.checked)}/>{t("Use deployment settings")}</label>}
            {manual&&<>
              <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
                <label>{t("Database host")}<Input name="host" dir="ltr" placeholder="127.0.0.1" required maxLength={253}/></label>
                <label>{t("Port")}<Input name="port" type="number" dir="ltr" min="1" max="65535" defaultValue="3306" required/></label>
              </div>
              <label>{t("Database name")}<Input name="database" dir="ltr" defaultValue="relayscope" required maxLength={64}/></label>
              <label>{t("Database user")}<Input name="user" dir="ltr" autoComplete="off" required maxLength={32}/></label>
              <label>{t("Password")}<Input name="dbPassword" dir="ltr" type="password" autoComplete="off" required maxLength={1024}/></label>
            </>}
            {state.needsCode&&<label>{t("Setup code")}<Input name="code" dir="ltr" type="password" autoComplete="off" required minLength={20} maxLength={250} placeholder="OPS_SETUP_CODE"/></label>}
            </>:<>
              <p className="flex items-center gap-2 text-sm text-emerald-700"><ShieldCheck size={17}/>{driver==="sqlite"?"SQLite":"MySQL"} · {t("Connected")}</p>
              <label>{t("Administrator username")}<Input name="login" dir="ltr" autoComplete="username" required minLength={3} maxLength={40} pattern="[a-zA-Z0-9_.\-]{3,40}" placeholder="root"/><small className="text-muted-foreground">{t("3–40 characters, letters, numbers or _ .")}</small></label>
              <label>{t("Password")}<Input name="password" dir="ltr" type="password" autoComplete="new-password" minLength={12} maxLength={160} required placeholder={t("At least 12 characters.")}/></label>
              <label>{t("Confirm password")}<Input name="confirm" dir="ltr" type="password" autoComplete="new-password" minLength={12} maxLength={160} required/></label>
            </>}
          </fieldset>
          {error&&<p className="flex items-center gap-2 text-sm text-destructive" role="alert"><CircleAlert size={16}/>{error}</p>}
          <div className="flex flex-wrap justify-end gap-3 max-sm:flex-col-reverse">
            {ticket&&<Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={()=>{setTicket("");setError("")}}>{t("Back")}</Button>}
            <Button type="submit" className="!h-auto min-h-11 w-full max-w-full px-4 py-2 !whitespace-normal sm:w-auto" disabled={busy}>
              {busy&&<LoaderCircle className="animate-spin"/>}{ticket?t("Finish setup and sign in"):t("Test connection and continue")}
              {!busy&&<ArrowRight className="rtl:rotate-180"/>}
            </Button>
          </div>
        </form>}
        {!state&&error&&<Button onClick={()=>location.reload()}>{t("Reload page")}</Button>}
      </section>
    </div>
  </main>
}
createRoot(document.getElementById("root")!).render(<Installer/>)
