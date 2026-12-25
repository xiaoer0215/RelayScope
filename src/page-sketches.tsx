import {useState,type CSSProperties} from "react"
import {createRoot} from "react-dom/client"
import {Activity,ArrowDownRight,ArrowRight,ArrowUpRight,BadgeCheck,Bot,Check,ChevronRight,CircleHelp,Code2,Copy,ExternalLink,Globe2,Heart,Layers3,LockKeyhole,Mail,MessageCircle,Network,ScanSearch,Search,ShieldCheck,Sparkles,Star,Timer,UserRound} from "lucide-react"
import {BrandMark} from "./visuals"
import {Button} from "./ui/button"
import {Checkbox} from "./ui/checkbox"
import {Input} from "./ui/input"

type SketchPage="home"|"login"|"site"

function SketchHeader({active}:{active?:SketchPage}){
  return <header className="sketch-header">
    <a className="sketch-brand" href="./index.html"><BrandMark/><span>RelayScope</span></a>
    <nav aria-label="预览导航">
      <a href="./home.html" aria-current={active==="home"?"page":undefined}>服务商</a>
      <a href="./site.html" aria-current={active==="site"?"page":undefined}>服务详情</a>
      <a href="./login.html" aria-current={active==="login"?"page":undefined}>登录</a>
    </nav>
    <span className="preview-tag"><span/>页面草图</span>
  </header>
}

function BackgroundNetwork(){
  return <div className="hero-network" aria-hidden="true">
    <svg viewBox="0 0 560 300" preserveAspectRatio="none" fill="none">
      <path className="network-path path-a" d="M-15 224h111c58 0 64-142 128-142h107c48 0 63 72 117 72h126"/>
      <path className="network-path path-b" d="M-12 94h83c55 0 56 114 122 114h115c64 0 58-143 129-143h125"/>
      <path className="network-path path-c" d="M-15 271h171c55 0 55-72 116-72h133c52 0 66-63 117-63h55"/>
      <path className="network-dots" d="M0 0h560v300H0z"/>
      <circle className="route-point point-a" cx="96" cy="224" r="4"/><circle className="route-point point-b" cx="222" cy="208" r="4"/>
      <circle className="route-point point-c" cx="231" cy="82" r="4"/><circle className="route-point point-d" cx="463" cy="154" r="4"/>
    </svg>
    <span className="network-icon icon-one"><Bot/></span>
    <span className="network-icon icon-two"><Code2/></span>
    <span className="network-icon icon-three"><Sparkles/></span>
    <span className="network-icon icon-four"><Network/></span>
  </div>
}

function HomeSketch(){
  const [query,setQuery]=useState("")
  const [notice,setNotice]=useState("")
  const terms=["Claude Code","Codex","Gemini","DeepSeek"]
  return <>
    <SketchHeader active="home"/>
    <main className="sketch-home">
      <section className="home-hero">
        <BackgroundNetwork/>
        <div className="hero-content">
          <div className="hero-eyebrow"><span><Activity size={14}/></span>面向开发者的 AI API 选型目录</div>
          <h1><span className="hero-title-top">AI API</span> 服务评测与选型</h1>
          <p>按模型或工具查找服务商，查看模型验真、分组倍率与可用性。</p>
          <form className="hero-search" onSubmit={event=>{event.preventDefault();setNotice(query?`预览搜索：${query}`:"请输入模型、工具或服务商名称")}}>
            <Search size={19}/>
            <Input aria-label="搜索服务商、模型或工具" value={query} onChange={event=>setQuery(event.currentTarget.value)} placeholder="搜索服务商、域名、模型或工具"/>
            <Button type="submit"><Search size={16}/>搜索</Button>
          </form>
          <div className="hero-popular"><span>热门搜索</span>{terms.map((term,index)=><button key={term} type="button" onClick={()=>setQuery(term)}><i className={`popular-mark mark-${index}`}>{["C","⌘","✦","D"][index]}</i>{term}</button>)}</div>
          <div className="hero-footnote"><span><span className="live-dot"/>背景线路示意</span><span>图标和轨迹用于氛围展示，不代表实时探测</span></div>
          {notice&&<p className="preview-notice" role="status">{notice} · 草图不会执行查询</p>}
        </div>
      </section>
      <section className="home-lower">
        <div><div className="section-kicker">DISCOVER</div><h2>先看清服务，再决定接入</h2><p>把模型覆盖、运行情况和站点信息放在一起，减少来回查找。</p></div>
        <div className="discover-points"><span><ScanSearch/>模型验真记录</span><span><Layers3/>分组与倍率</span><span><ShieldCheck/>公开站点资料</span></div>
      </section>
    </main>
    <SketchFooter/>
  </>
}

function SketchFooter(){return <footer className="sketch-footer"><span>RelayScope 页面方案预览</span><span>预览数据与交互为示意</span></footer>}

function LoginSketch(){
  const [emailMode,selectEmail]=useState(false)
  const [accepted,accept]=useState(false)
  const [notice,setNotice]=useState("")
  return <>
    <SketchHeader active="login"/>
    <main className="login-stage">
      <section className="login-layout">
        <aside className="login-welcome">
          <div className="welcome-overline"><ShieldCheck size={15}/>你的 RelayScope 个人空间</div>
          <h1>检测有据，<br/><span>进度一目了然。</span></h1>
          <p>登录后管理验真报告、评价、福利与站点申请，相关处理记录都能随时查看。</p>
          <div className="workspace-preview" aria-label="个人工作台界面示意">
            <div className="workspace-top"><div><b>个人工作台</b><small>账号活动一览</small></div><span className="workspace-avatar"><UserRound size={18}/></span></div>
            <div className="workspace-stats">
              <article><span><ScanSearch/></span><b>验真记录</b><strong>03 <small>份</small></strong><em><Check size={12}/>最近更新</em></article>
              <article><span><MessageCircle/></span><b>评价与反馈</b><strong>02 <small>条</small></strong><em><ArrowUpRight size={12}/>有新回复</em></article>
              <article><span><Globe2/></span><b>站点申请</b><strong>01 <small>项</small></strong><em className="pending"><Timer size={12}/>处理中</em></article>
            </div>
            <div className="workspace-bottom"><span><LockKeyhole size={14}/>账号记录仅对本人开放</span><span className="workspace-link">查看工作台<ArrowRight size={13}/></span></div>
          </div>
          <div className="welcome-note"><BadgeCheck size={16}/>报告、评价和申请状态集中管理</div>
        </aside>
        <section className="login-card" aria-labelledby="login-title">
          <div className="login-mobile-brand"><BrandMark/><span>RelayScope</span></div>
          <div className="login-card-heading"><span className="login-card-icon"><UserRound size={20}/></span><div><div className="section-kicker">MEMBER ACCESS</div><h2 id="login-title">登录用户中心</h2></div></div>
          <p className="login-card-intro">欢迎回来，登录后继续管理你的记录。</p>
          <div className="login-methods" role="group" aria-label="登录方式">
            <button type="button" aria-pressed={!emailMode} onClick={()=>{selectEmail(false);setNotice("")}}><LockKeyhole size={15}/>密码登录</button>
            <button type="button" aria-pressed={emailMode} onClick={()=>{selectEmail(true);setNotice("")}}><Mail size={15}/>邮箱验证码</button>
          </div>
          <form className="login-form" onSubmit={event=>{event.preventDefault();setNotice("这是演示界面，表单内容没有发送")}}>
            <label>{emailMode?"邮箱地址":"账号或邮箱"}<Input autoComplete="username" placeholder={emailMode?"name@example.com":"输入账号或邮箱"}/></label>
            {emailMode?<div className="code-entry"><label>邮箱验证码<Input inputMode="numeric" placeholder="输入 6 位验证码"/></label><Button type="button" variant="outline" onClick={()=>setNotice("演示界面不会发送验证码")}>获取验证码</Button></div>:
              <label className="password-label"><span>密码</span><button type="button" onClick={()=>setNotice("找回密码是原页面保留的独立流程")}>忘记密码？</button><Input type="password" autoComplete="current-password" placeholder="输入密码"/></label>}
            <div className="login-consent"><Checkbox id="sketch-consent" checked={accepted} onCheckedChange={value=>accept(value===true)}/><label htmlFor="sketch-consent">我已阅读并同意 <a href="#terms" onClick={event=>event.preventDefault()}>用户协议</a> 与 <a href="#privacy" onClick={event=>event.preventDefault()}>隐私政策</a></label></div>
            <Button className="login-submit" type="submit" disabled={!accepted}>登录用户中心<ArrowRight size={16}/></Button>
          </form>
          <div className="login-divider"><span/>或使用快捷登录<span/></div>
          <div className="oauth-demo"><button type="button" onClick={()=>setNotice("OAuth 登录入口将在正式页面沿用")}>G <span>Google</span></button><button type="button" onClick={()=>setNotice("OAuth 登录入口将在正式页面沿用")}>⌘ <span>GitHub</span></button><button type="button" onClick={()=>setNotice("OAuth 登录入口将在正式页面沿用")}>L <span>Linux.do</span></button></div>
          <p className="login-register">还没有账号？<button type="button" onClick={()=>setNotice("注册流程将在正式页面沿用")}>创建个人账号<ArrowRight size={14}/></button></p>
          {notice&&<p className="login-demo-note" role="status">{notice}</p>}
          <p className="login-security"><ShieldCheck size={14}/>仅展示界面布局，输入内容不会提交或保存</p>
        </section>
      </section>
    </main>
    <SketchFooter/>
  </>
}

const sectionIds=["performance","groups","identity","checks","access","reviews"]
const sectionNames=["运行概览","分组与倍率","模型验真","检测记录","接入说明","用户评价"]

function SiteSketch(){
  const [active,setActive]=useState("performance")
  const [saved,setSaved]=useState(false)
  const [notice,setNotice]=useState("")
  const jump=(id:string)=>{setActive(id);document.getElementById(`demo-${id}`)?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"})}
  return <>
    <SketchHeader active="site"/>
    <main className="site-page">
      <div className="site-breadcrumb"><a href="./home.html">服务商</a><ChevronRight size={13}/><span>UoCode</span><span className="sample-label">布局与内容示意</span></div>
      <section className="site-identity">
        <div className="provider-emblem">U</div>
          <div className="site-title-block"><div className="site-name-row"><h1>UoCode</h1><span className="badge-official"><BadgeCheck size={16}/><b>官方入驻</b></span><span className="site-listing"><BadgeCheck size={15}/>公开收录</span></div><a className="site-domain" href="https://www.uocode.com" onClick={event=>{event.preventDefault();setNotice("预览中未打开站点")}}><Globe2 size={15}/>www.uocode.com<ExternalLink size={13}/></a>
          <p>面向普通用户、创作者、办公人群及 AI 进阶使用者的模型服务平台。</p>
          <div className="site-tags"><span>AI API</span><span>模型服务</span><span>公开资料</span></div>
        </div>
        <div className="site-actions"><Button variant="outline" onClick={()=>setSaved(!saved)}><Heart size={15} fill={saved?"currentColor":"none"}/>{saved?"已收藏":"收藏"}</Button><Button variant="outline" onClick={()=>setNotice("预览链接已复制示意") }><Copy size={15}/>复制链接</Button><Button onClick={()=>setNotice("预览中未打开站点")}><ExternalLink size={15}/>访问官网</Button></div>
      </section>
      {notice&&<div className="site-preview-notice" role="status">{notice}</div>}
      <section className="site-facts" aria-label="服务商信息摘要">
        <article><span>站点状态</span><strong><i className="fact-dot"/>公开展示</strong><small>数据以站点页面为准</small></article>
        <article><span>模型覆盖</span><strong>按分组查看</strong><small>接口与型号关联</small></article>
        <article><span>运行记录</span><strong>查看可用性</strong><small>区分 API 与网页访问</small></article>
        <article><span>用户反馈</span><strong>评价与回复</strong><small>公开内容可追溯</small></article>
      </section>
      <nav className="site-section-nav" aria-label="服务商详情目录">
        {sectionIds.map((id,index)=><button key={id} type="button" aria-current={active===id?"location":undefined} onClick={()=>jump(id)}>{[<Activity/>,<Layers3/>,<ScanSearch/>,<Timer/>,<ArrowDownRight/>,<Star/>][index]}{sectionNames[index]}</button>)}
      </nav>
      <div className="site-content-grid">
        <div className="site-main-column">
          <section className="site-panel availability-panel" id="demo-performance">
            <div className="panel-heading"><div><div className="section-kicker">SERVICE HEALTH</div><h2>运行概览</h2><p>分别查看 API 调用和官网访问情况</p></div><span className="demo-stat-tag"><span/>数据示意</span></div>
            <div className="availability-summary"><div><span>API 可用性</span><strong>—</strong><small>等待检测数据</small></div><div><span>在线率</span><strong>—</strong><small>等待检测数据</small></div><div><span>最近更新</span><strong>—</strong><small>以报告时间为准</small></div></div>
            <div className="availability-chart"><div className="chart-label"><span>近 24 小时连通情况</span><span>每段代表一段时间</span></div><div className="chart-bars" aria-hidden="true">{Array.from({length:32},(_,index)=><i key={index} style={{"--bar":`${38+(index*17%58)}%`} as CSSProperties}/>)}</div><div className="chart-legend"><span><i/>可连通</span><span><i/>待检测</span><a href="#demo-checks" onClick={event=>{event.preventDefault();jump("checks")}}>查看检测记录<ChevronRight size={13}/></a></div></div>
          </section>
          <section className="site-panel group-panel" id="demo-groups">
            <div className="panel-heading"><div><div className="section-kicker">MODEL ACCESS</div><h2>分组与倍率</h2><p>型号、协议和倍率按站方公开资料展示</p></div><Button variant="outline" size="sm" onClick={()=>setNotice("分组数据是预览示意")}>了解倍率<CircleHelp size={14}/></Button></div>
            <article className="group-card"><div className="group-symbol"><Layers3/></div><div className="group-info"><b>文本模型分组</b><small>API · 型号信息以实时读取结果为准</small><div className="group-model-tags"><span>Claude 系列</span><span>GPT 系列</span><span>更多型号</span></div></div><div className="group-ratio"><span>分组倍率</span><strong>查看详情<ChevronRight size={14}/></strong></div></article>
            <article className="group-card"><div className="group-symbol group-symbol-blue"><Network/></div><div className="group-info"><b>工具调用分组</b><small>API · 支持情况需按具体型号验证</small><div className="group-model-tags"><span>工具调用</span><span>长上下文</span></div></div><div className="group-ratio"><span>分组倍率</span><strong>查看详情<ChevronRight size={14}/></strong></div></article>
          </section>
          <section className="site-panel identity-panel" id="demo-identity"><div className="panel-heading"><div><div className="section-kicker">VERIFICATION</div><h2>模型验真</h2><p>查看型号能力、协议与验真结论</p></div><Button variant="outline" onClick={()=>setNotice("验真报告入口在正式页面保留")}>查看报告<ArrowRight size={15}/></Button></div><div className="empty-preview"><ScanSearch/><span><b>从支持的分组中选择型号</b><small>提交检测后可查看模型响应与验真依据</small></span></div></section>
        </div>
        <aside className="site-aside">
          <section className="aside-card" id="demo-access"><div className="aside-heading"><span><ArrowDownRight/></span><div><div className="section-kicker">GET STARTED</div><h2>接入说明</h2></div></div><p>查看接口地址、认证方式和模型名称，再按实际返回结果验证。</p><Button className="aside-cta" onClick={()=>setNotice("接入说明入口在正式页面保留")}>查看接入指引<ArrowRight size={15}/></Button><div className="aside-note"><LockKeyhole size={14}/>API Key 仅在个人检测流程使用</div></section>
          <section className="aside-card reviews-preview" id="demo-reviews"><div className="aside-heading"><span className="review-star"><Star/></span><div><div className="section-kicker">COMMUNITY</div><h2>用户评价</h2></div></div><p>集中展示用户评分、评价内容与站点回复。</p><div className="review-preview-line"><span className="review-avatar">林</span><span className="review-author-block"><b>认证站长</b><small>回复状态与站点关联身份</small></span><span className="badge-owner"><span className="owner-icon"><UserRound size={15}/><b>V</b></span><strong>认证站长</strong></span><ChevronRight size={15}/></div><Button variant="outline" className="aside-cta" onClick={()=>setNotice("评价入口在正式页面保留")}>查看全部评价<ArrowRight size={15}/></Button></section>
          <section className="aside-meta"><div><span>资料来源</span><strong>公开收录信息</strong></div><div><span>最近更新</span><strong>页面数据载入后显示</strong></div><a href="#demo-checks" onClick={event=>{event.preventDefault();jump("checks")}}>检测记录<ChevronRight size={14}/></a></section>
        </aside>
      </div>
      <div className="site-disclaimer"><ShieldCheck size={15}/>此页是布局草图，统计图和分组卡片属于示意内容，正式展示会绑定对应服务商的真实公开数据。</div>
    </main>
    <SketchFooter/>
  </>
}

function SketchIndex(){
  return <main className="sketch-index"><div className="index-brand"><BrandMark/><span>RelayScope · 页面改版草图</span></div><h1>三个页面方案预览</h1><p>选择一个页面查看布局方向。页面数据与交互均为演示，不会提交信息或更改现有网站。</p><div className="sketch-links"><a href="./home.html"><span className="link-icon"><Network/></span><b>首页背景动效</b><small>动态线路与图标，支持减少动态效果设置</small><ArrowRight/></a><a href="./login.html"><span className="link-icon"><LockKeyhole/></span><b>登录页重设计</b><small>个人工作台示意与清晰的表单层级</small><ArrowRight/></a><a href="./site.html"><span className="link-icon"><Globe2/></span><b>服务详情重设计</b><small>品牌主卡、横向目录和内容分区</small><ArrowRight/></a></div></main>
}

const page=(document.body.dataset.page||"index") as SketchPage|"index"
createRoot(document.getElementById("root")!).render(page==="home"?<HomeSketch/>:page==="login"?<LoginSketch/>:page==="site"?<SiteSketch/>:<SketchIndex/>)
