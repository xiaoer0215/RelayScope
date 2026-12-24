import {useEffect,useId,useRef,useState,type FormEvent} from "react"
import {createRoot} from "react-dom/client"
import {ArrowLeft,ArrowRight,Check,CheckCircle2,CircleAlert,Database,Eye,EyeOff,HardDrive,Info,LoaderCircle,LockKeyhole,ShieldCheck} from "lucide-react"
import {useTranslation} from "react-i18next"
import {href,localizedError,tr} from "./i18n"
import {Brand} from "./visuals"
import {LanguageMenu} from "./language-menu"
import {Button} from "./ui/button"
import {Card} from "./ui/card"
import {Input} from "./ui/input"
import {ValidationNotice} from "./ui/validation-notice"
import {NativeSelect,NativeSelectOption} from "./ui/native-select"

type Driver="sqlite"|"mysql"
type Mode="live"|"demo"
type InstallStatus={
  driver:Driver
  available:Driver[]
  redis:boolean
  defaultMode:Mode
  csrf:string
}
type DatabaseCheck={
  ticket:string
  driver:Driver
  redis:boolean
  mode?:Mode
}
type Administrator={login:string,password:string,confirm:string}

class InstallError extends Error{
  readonly status:number
  constructor(message:string,status:number){
    super(message)
    this.status=status
  }
}

async function request<T>(path:string,options:{csrf?:string,data?:unknown,signal?:AbortSignal}={}):Promise<T>{
  const response=await fetch("/api/v1/install"+path,{
    method:options.csrf?"POST":"GET",
    credentials:"same-origin",
    cache:"no-store",
    redirect:"error",
    signal:options.signal,
    ...(options.csrf?{
      headers:{"Content-Type":"application/json","csrf-token":options.csrf},
      body:JSON.stringify(options.data)
    }:{})
  })
  if(response.status===404){
    location.replace(href("ops"))
    throw new InstallError("",404)
  }
  const result=await response.json().catch(()=>undefined)
  if(!response.ok){
    const message=typeof result?.error==="string"?localizedError(result.error):tr("安装服务暂时不可用，请稍后重试。")
    throw new InstallError(message,response.status)
  }
  if(!result)throw new InstallError(tr("安装服务暂时不可用，请稍后重试。"),response.status)
  return result as T
}

function Installer(){
  const {t}=useTranslation()
  const id=useId()
  const heading=useRef<HTMLHeadingElement>(null)
  const pending=useRef(false)
  const [status,setStatus]=useState<InstallStatus>()
  const [driver,setDriver]=useState<Driver>("sqlite")
  const [mode,setMode]=useState<Mode>("live")
  const [step,setStep]=useState(0)
  const [attempt,retry]=useState(0)
  const [check,setCheck]=useState<DatabaseCheck>()
  const [values,setValues]=useState<Administrator>({login:"",password:"",confirm:""})
  const [visible,showPassword]=useState({password:false,confirm:false})
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState("")
  const title=t("Set up {{name}}",{name:"RelayScope"})
  const lockedMode=check?.mode
  const names=[t("Database check"),t("Administrator account"),t("Run mode"),t("Review and initialize")]
  const notes=[
    t("Verify database access"),
    t("Create administrator credentials"),
    t("Choose how the system runs"),
    t("Confirm and complete setup")
  ]
  const databaseName=driver==="mysql"?"MySQL":"SQLite"

  useEffect(()=>{document.title=title+" · RelayScope"},[title])
  useEffect(()=>{
    const controller=new AbortController()
    let timedOut=false
    const timeout=window.setTimeout(()=>{timedOut=true;controller.abort()},15000)
    setStatus(undefined)
    setError("")
    request<InstallStatus>("",{signal:controller.signal}).then(result=>{
      if(controller.signal.aborted)return
      setDriver(result.driver)
      setMode(result.defaultMode)
      setStatus(result)
    }).catch(problem=>{
      if(controller.signal.aborted&&!timedOut)return
      if(problem instanceof InstallError&&problem.status===404)return
      setError(problem instanceof InstallError?problem.message:t("Could not reach the setup service. Check the connection and try again."))
    }).finally(()=>window.clearTimeout(timeout))
    return ()=>{controller.abort();window.clearTimeout(timeout)}
  },[attempt,t])

  useEffect(()=>{
    if(!status)return
    heading.current?.focus({preventScroll:true})
    heading.current?.scrollIntoView({block:"nearest"})
  },[step,!!status])

  function move(next:number){
    setError("")
    setStep(next)
  }

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!status||pending.current)return
    setError("")
    if(step===1&&values.password!==values.confirm){
      setError(t("Passwords do not match."))
      document.getElementById(id+"-confirm")?.focus()
      return
    }
    pending.current=true
    setBusy(true)
    try{
      if(step===0){
        const result=await request<DatabaseCheck>("/database",{csrf:status.csrf,data:{driver}})
        setCheck(result)
        setDriver(result.driver)
        if(result.mode)setMode(result.mode)
        setStep(1)
      }else if(step<3){
        setStep(step+1)
      }else if(!check){
        setStep(0)
        setError(t("Run the database check before initializing the system."))
      }else{
        await request("/finish",{
          csrf:status.csrf,
          data:{ticket:check.ticket,login:values.login.trim(),password:values.password,mode}
        })
        setValues({login:"",password:"",confirm:""})
        location.replace(href("ops"))
      }
    }catch(problem){
      if(problem instanceof InstallError&&problem.status===404)return
      if(step===3&&problem instanceof InstallError&&problem.status===403){
        setCheck(undefined)
        setStep(0)
        setError(t("The database check expired. Run it again. Your administrator details have been kept on this page."))
      }else{
        setError(problem instanceof InstallError?problem.message:t("Could not reach the setup service. Check the connection and try again."))
      }
    }finally{
      pending.current=false
      setBusy(false)
    }
  }

  return <main className="install-page min-h-dvh px-3 py-5 sm:px-6 sm:py-8">
    <div className="mx-auto w-full min-w-0 max-w-[1024px]">
      <header className="mb-7 flex items-center justify-between gap-3 sm:mb-9">
        <Brand name="RelayScope"/>
        <LanguageMenu/>
      </header>
      <div className="install-intro mb-6 text-center sm:mb-8">
        <h1>{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("Complete the setup wizard before signing in for the first time.")}</p>
      </div>
      <Card className="install-card min-w-0">
        <header className="install-card-head">
          <h2>{t("System setup wizard")}</h2>
          <ol className="install-steps mt-5 grid min-w-0 grid-cols-2 gap-2.5 sm:grid-cols-4" aria-label={t("Installation progress")}>
            {names.map((name,index)=><li key={name} className="install-step flex min-w-0 items-start gap-2.5"
              aria-current={index===step?"step":undefined} data-complete={index<step||undefined}>
              <span className="install-step-number grid shrink-0 place-items-center" aria-hidden="true">{index<step?<Check size={14}/>:index+1}</span>
              <span className="min-w-0"><b>{name}</b><small>{notes[index]}</small></span>
            </li>)}
          </ol>
        </header>
        {!status&&!error&&<div className="install-loading flex items-center justify-center gap-2.5 p-8 sm:p-12" role="status">
          <LoaderCircle size={20} className="animate-spin" aria-hidden="true"/>{t("Checking the deployment configuration…")}
        </div>}
        {status&&<form onSubmit={submit} aria-busy={busy} autoComplete="off">
          <fieldset className="install-body min-w-0" disabled={busy}>
            <div className="install-section-heading mb-5">
              <h3 ref={heading} tabIndex={-1}>{names[step]}</h3>
              <p>{step===0?t("Connection settings come from deployment. No database username or password is needed here."):
                step===1?t("This account has full control of this installation. Keep its credentials safe."):
                  step===2?t("Choose the initial data source for this installation."):
                    t("Review these settings. The system will create the administrator and open the management workspace.")}</p>
            </div>

            {step===0&&<div className="grid min-w-0 gap-4">
              <section className="install-database rounded-md border p-4 sm:p-5" aria-label={t("Detected deployment")}>
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{t("Detected deployment")}</p>
                    <h4 className="mt-1 flex items-center gap-2 text-lg">
                      {driver==="mysql"?<Database size={19}/>:<HardDrive size={19}/>}
                      {databaseName}{driver==="mysql"&&status.redis?" + Redis":""}
                    </h4>
                  </div>
                  {status.available.length>1?<label className="install-driver grid gap-1 text-xs text-muted-foreground">
                    <span>{t("Database engine")}</span>
                    <NativeSelect value={driver} aria-label={t("Database engine")} onChange={event=>{
                      setDriver(event.target.value as Driver)
                      setCheck(undefined)
                      setError("")
                    }}>
                      {status.available.map(item=><NativeSelectOption key={item} value={item}>{item==="mysql"?"MySQL":"SQLite"}</NativeSelectOption>)}
                    </NativeSelect>
                  </label>:<span className="install-check-state flex items-center gap-1.5" data-verified={!!check||undefined}>
                    {check?<CheckCircle2 size={14}/>:<Info size={14}/>}
                    {check?t("Connection verified"):t("Awaiting connection check")}
                  </span>}
                </div>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{driver==="sqlite"?
                  t("SQLite keeps all application data in one file. No separate database server is required."):
                  t("MySQL uses the database service prepared during deployment. Its credentials are managed by the deployment configuration.")}</p>
                {driver==="mysql"&&status.redis&&<p className="mt-2 flex items-center gap-1.5 text-xs leading-5 text-muted-foreground">
                  <Info size={14}/>{check?.redis?t("Redis connection verified."):t("Redis is configured. Its connection will be tested with the database.")}
                </p>}
              </section>
              <aside className="install-note flex items-start gap-2.5" role="note">
                <HardDrive size={17} className="mt-0.5 shrink-0" aria-hidden="true"/>
                <div className="min-w-0"><b>{t("Keep your data persistent")}</b><p>{driver==="sqlite"?
                  t("Persist the application data directory when running in a container or temporary environment. Back it up before replacing the deployment."):
                  t("Keep the MySQL data volume and maintain regular backups. Recreating a database container must not remove its data.")}</p></div>
              </aside>
              {!status.available.includes("mysql")&&<p className="install-deployment-hint flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true"/>{t("MySQL + Redis is available through automatic deployment. Reopen this wizard after deploying that option.")}
              </p>}
            </div>}

            {step===1&&<div className="install-admin grid min-w-0 gap-4">
              <div className="install-verified flex items-center gap-2" role="status"><CheckCircle2 size={16}/>{t("{{database}} read/write check passed",{database:check?.driver==="mysql"?"MySQL":"SQLite"})}</div>
              <label className="grid min-w-0 gap-2">
                <span>{t("Administrator username")}</span>
                <Input id={id+"-login"} name="login" value={values.login} onChange={event=>setValues(previous=>({...previous,login:event.target.value}))}
                  dir="ltr" autoComplete="username" required minLength={3} maxLength={40} pattern="[a-zA-Z0-9_.\-]{3,40}"
                  aria-describedby={id+"-login-note"} placeholder="root"/>
                <small id={id+"-login-note"}>{t("Use 3–40 Latin letters, digits, underscores, dots or hyphens.")}</small>
              </label>
              {(["password","confirm"] as const).map(field=><div key={field} className="grid min-w-0 gap-2">
                <label htmlFor={id+"-"+field}>{field==="password"?t("Password"):t("Confirm password")}</label>
                <div className="install-password relative flex items-center">
                  <Input id={id+"-"+field} name={field} value={values[field]} onChange={event=>setValues(previous=>({...previous,[field]:event.target.value}))}
                    dir="ltr" type={visible[field]?"text":"password"} autoComplete="new-password" minLength={12} maxLength={160} required
                    placeholder={field==="password"?t("At least 12 characters."):undefined} aria-describedby={field==="password"?id+"-password-note":undefined}/>
                  <Button type="button" size="icon" variant="ghost" aria-controls={id+"-"+field}
                    aria-label={(visible[field]?t("Hide password"):t("Show password"))+" · "+(field==="password"?t("Password"):t("Confirm password"))}
                    onClick={()=>showPassword(previous=>({...previous,[field]:!previous[field]}))}>
                    {visible[field]?<EyeOff size={17}/>:<Eye size={17}/>}
                  </Button>
                </div>
                {field==="password"&&<small id={id+"-password-note"}>{t("Use at least 12 characters. This password is not shown in the final review.")}</small>}
              </div>)}
            </div>}

            {step===2&&<div className="install-mode grid min-w-0 gap-3">
              {lockedMode&&<aside className="install-mode-lock flex items-start gap-2.5" role="note"><LockKeyhole size={16} className="mt-0.5 shrink-0"/><p>{t("This database already has a run mode. Keep it to complete the interrupted installation.")}</p></aside>}
              {(["live","demo"] as const).map(item=><label key={item} className="install-mode-option flex min-w-0 items-start gap-3" data-selected={mode===item||undefined} data-locked={!!lockedMode||undefined}>
                <input type="radio" name="mode" value={item} checked={mode===item} disabled={!!lockedMode} onChange={()=>setMode(item)}/>
                <span className="min-w-0"><b>{item==="live"?t("Live operation"):t("Demo operation")}</b><small>{item==="live"?
                  t("Use real provider records and monitoring data for public operation."):
                  t("Use a sample catalog and monitoring data to explore the system.")}</small></span>
                {lockedMode===item&&<LockKeyhole size={15} className="ms-auto mt-0.5 shrink-0" aria-label={t("Mode locked")}/>}
              </label>)}
            </div>}

            {step===3&&<div className="install-review grid min-w-0 gap-5">
              <div className="text-center">
                <span className="install-review-icon mx-auto grid place-items-center"><ShieldCheck size={29} aria-hidden="true"/></span>
                <h4 className="mt-3 text-xl">{t("Ready to initialize")}</h4>
              </div>
              <dl className="min-w-0 rounded-md border">
                <div className="install-review-row flex min-w-0 items-center gap-3">
                  <div className="min-w-0 flex-1"><dt>{t("Database engine")}</dt><dd>{databaseName}{check?.redis?" + Redis":""}<span className="install-summary-ok"><CheckCircle2 size={13}/>{t("Connection verified")}</span></dd></div>
                  <Button type="button" variant="ghost" size="sm" onClick={()=>move(0)}>{t("Edit")}</Button>
                </div>
                <div className="install-review-row flex min-w-0 items-center gap-3">
                  <div className="min-w-0 flex-1"><dt>{t("Administrator account")}</dt><dd><bdi dir="ltr">{values.login.trim()}</bdi><span className="install-password-set"><LockKeyhole size={13}/>{t("Password set")}</span></dd></div>
                  <Button type="button" variant="ghost" size="sm" onClick={()=>move(1)}>{t("Edit")}</Button>
                </div>
                <div className="install-review-row flex min-w-0 items-center gap-3">
                  <div className="min-w-0 flex-1"><dt>{t("Run mode")}</dt><dd>{mode==="live"?t("Live operation"):t("Demo operation")}{lockedMode&&<LockKeyhole size={13} aria-label={t("Mode locked")}/>}</dd></div>
                  <Button type="button" variant="ghost" size="sm" onClick={()=>move(2)}>{lockedMode?t("View"):t("Edit")}</Button>
                </div>
              </dl>
            </div>}
          </fieldset>
          {error&&<div className="install-error flex items-start gap-2.5" role="alert"><CircleAlert size={17} className="mt-0.5 shrink-0"/><p>{error}</p></div>}
          <footer className="install-footer flex min-w-0 flex-wrap items-center justify-between gap-3">
            <span className="install-progress-text">{t("Step {{current}} of {{total}}",{current:step+1,total:names.length})}</span>
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              {step>0&&<Button type="button" variant="outline" disabled={busy} onClick={()=>move(step-1)}><ArrowLeft size={15} className="rtl:rotate-180"/>{t("Previous step")}</Button>}
              <Button type="submit" disabled={busy}>
                {busy&&<LoaderCircle size={16} className="animate-spin" aria-hidden="true"/>}
                {busy?(step===0?t("Checking database…"):step===3?t("Initializing…"):t("Loading")):
                  step===0?t("Check database and continue"):step===3?t("Initialize and open management"):t("Continue")}
                {!busy&&<ArrowRight size={15} className="rtl:rotate-180" aria-hidden="true"/>}
              </Button>
            </div>
          </footer>
        </form>}
        {!status&&error&&<div className="install-unavailable grid gap-4 p-5 sm:p-7">
          <p className="flex items-start gap-2 text-sm text-destructive" role="alert"><CircleAlert size={17} className="mt-0.5 shrink-0"/>{error}</p>
          <Button type="button" className="w-fit" variant="outline" onClick={()=>retry(previous=>previous+1)}>{t("Retry")}</Button>
        </div>}
      </Card>
      <p className="install-footer-note mt-5 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
        <ShieldCheck size={14} aria-hidden="true"/>{t("No installation license key is required. Database credentials stay on the server.")}
      </p>
    </div>
  </main>
}

createRoot(document.getElementById("root")!).render(<><ValidationNotice/><Installer/></>)
