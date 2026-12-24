import {createRoot} from "react-dom/client"
import { CircleAlert, CircleCheck, Plus, X } from "lucide-react"
import {AccountPage,AccountMobileMenu,SignIn} from "./account"
import {Submit} from "./submit"
import {OfferList} from "./benefits"
import {CommunityProvider,useCommunity} from "./community-context"
import {Scope,useNavigation,useApp,Link} from "./state"
import {bootCatalog,messageFor} from "./api"
import {LanguageMenu} from "./language-menu"
import {tr} from "./i18n"
import {pathParts} from "./public-paths"
import {mode,settings} from "./config"
import {isPageHidden} from "./page-visibility"
import {Verification,VerificationReport} from "./verify"
import {Leaderboard} from "./leaderboard"
import {Operations} from "./ops/index"
import {Supplier} from "./supplier"
import {Brand} from "./visuals"
import {ModelCatalog,ModelPage} from "./pages"
import {Directory} from "./discovery"
import {Reports,ProbeReport} from "./reports"
import {Station} from "./station"
import {Monitor} from "./monitor"
import {Guide} from "./resources"
import {Tools} from "./tools"
import {Rulebook,Footer} from "./rulebook"
import {Button} from "./ui/button"
import {Announcements} from "./messages"
import {AccountButton,MainNavigation,SiteNotices} from "./header-actions"
import {NotFound} from "./not-found"
import {ConfirmProvider} from "./ui/confirm"
import {ValidationNotice} from "./ui/validation-notice"

function Header(){
  const {r}=useApp()
  const {account}=useCommunity()
  const inAccount=r.page==="account"&&account?.member
  return <header className="masthead" data-account={inAccount?true:undefined}>
    <div className="wrap mast-row">
      {inAccount&&<AccountMobileMenu data={account}/>}
      <Link to="" aria-label={settings.branding.name+" "+tr("首页")}><Brand name={settings.branding.name}/></Link>
      <MainNavigation/>
      <div className="header-actions">
        {mode==="demo"&&<span className="demo"><i/>{tr("样例数据")}</span>}
        <LanguageMenu/>
        <AccountButton/>
        <Link to="submit" className="primary-link"><Plus/>{tr("提交收录")}</Link>
      </div>
    </div>
  </header>
}
function View(){
  const {r}=useApp()
  switch(r.page){
    case "home":case "providers":case "saved":return <Directory/>
    case "ranking":return <Leaderboard/>
    case "verify":return <Verification/>
    case "check":return <VerificationReport/>
    case "reports":return <Reports/>
    case "report":return <ProbeReport p={r.site!}/>
    case "site":return <Station key={r.site!.id} p={r.site!}/>
    case "status":return <Monitor/>
    case "models":return <ModelCatalog/>
    case "model":return <ModelPage model={r.model!}/>
    case "guide":return <Guide/>
    case "tools":return <Tools/>
    case "about":case "rules":case "positions":case "terms":case "privacy":
    case "account-rules":case "owner-terms":case "verification-rules":case "offer-rules":return <Rulebook/>
    case "submit":return <Submit/>
    case "account":return <AccountPage/>
    case "login":case "register":return <SignIn key={r.page}/>
    case "offers":return <OfferList/>
    case "announcements":return <Announcements key={r.announcement} id={r.announcement}/>
    default:return <NotFound/>
  }
}
function App(){
  const nav=useNavigation()
  return <ConfirmProvider><ValidationNotice/><Scope.Provider value={nav}>
    <a className="skip" href="#main" onClick={e=>{e.preventDefault();document.getElementById("main")?.focus()}}>{tr("跳到内容")}</a>
    <CommunityProvider><Header/>{!isPageHidden("announcements",settings.branding.hiddenPages)&&<SiteNotices/>}
    {nav.stale&&<div className="catalog-stale" role="status">{tr("暂时无法更新数据，正在显示上次结果。恢复连接后将自动重试。")}</div>}
    <main id="main" tabIndex={-1}><View/></main>
    <Footer/></CommunityProvider>
    {nav.notice&&<div role={nav.notice.kind==="error"?"alert":"status"} className={"notice "+nav.notice.kind}>
      {nav.notice.kind==="error"?<CircleAlert size={18}/>:<CircleCheck size={18}/>}
      <span>{nav.notice.message}</span>
      <Button variant="ghost" size="icon-sm" aria-label={tr("关闭提示")} onClick={()=>nav.notify("")}><X size={14}/></Button>
    </div>}
  </Scope.Provider></ConfirmProvider>
}
const root=createRoot(document.getElementById("root")!)
let startup:AbortController|undefined
function start(){
  startup?.abort()
  const path="/"+pathParts(location.pathname).path
  if(path==="/ops"){root.render(<ConfirmProvider><ValidationNotice/><Operations/></ConfirmProvider>);return}
  if(path==="/supplier"){root.render(<ConfirmProvider><ValidationNotice/><Supplier/></ConfirmProvider>);return}
  const controller=startup=new AbortController()
  let timedOut=false
  root.render(<div className="boot" role="status"><Brand/><span>{tr("正在加载评测数据…")}</span></div>)
  const timer=window.setTimeout(()=>{timedOut=true;controller.abort()},15000)
  bootCatalog(controller.signal).then(()=>{
    if(startup===controller)root.render(<App/>)
  }).catch(e=>{
    if(startup!==controller)return
    const message=timedOut?tr("评测目录加载超时。请检查服务进程和数据库状态后重试。"):messageFor(e)
    root.render(<div className="boot" role="alert"><Brand/><span>{message}</span><Button onClick={start}>{tr("重新加载")}</Button></div>)
  }).finally(()=>window.clearTimeout(timer))
}
start()
