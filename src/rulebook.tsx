import {ArrowLeft,ArrowUp,ChevronRight,ClipboardCheck,FileText,Flame,Landmark,LockKeyhole,MessageSquareText,Scale,ShieldAlert} from "lucide-react"
import {Brand} from "./visuals"
import {settings,mode} from "./config"
import {Link,useApp} from "./state"
import {href,subtitle,tr} from "./i18n"
import {rulePages} from "./public-paths"
import {About} from "./resources"
import {RankingMethod} from "./leaderboard"
import {Badge} from "./ui/badge"

const topics={
  about:[ClipboardCheck,"评测方法与资料来源","2026-12-21"],
  positions:[Scale,"综合排名、最新上架与广告边界","2026-12-21"],
  heat:[Flame,"热度计算、每月调整与违规处理","2026-12-22"],
  feedback:[MessageSquareText,"星级、回复、举报与申诉","2026-12-21"],
  certification:[Landmark,"站点归属与企业资料","2026-12-22"],
  terms:[FileText,"使用条件、责任与风险","2026-12-21"],
  privacy:[LockKeyhole,"公开范围、资料保留与撤回","2026-12-21"]
} as const
type Topic=keyof typeof topics
const topicKeys=Object.keys(topics) as Topic[]
function PublicationDate({topic}:{topic:Topic}){
  const date=topics[topic][2]
  return <time className="rule-date" dateTime={date}>{tr("发布日期")} <bdi dir="ltr">{date}</bdi></time>
}
function HeatRules(){
  return <>
    <p>{tr("新站热度从 0 开始。平台不支持购买热度，热度和星级均不参与综合排名。")} {tr("按 UTC+8 自然日和自然月统计。")}</p>
    <dl className="heat-rules">
      <div><dt>{tr("独立访问")}</dt><dd>{tr("进入详情或访问官网，每人每站每天计 50。相同 IP、设备、环境或账号合并统计。")}</dd></div>
      <div><dt>{tr("主动探测")}</dt><dd>{tr("站长授权探测后，每个分组每天加 5 点。同组多个型号或重复授权只计一次，每站每天最多计 5 组，共 25 点。")}</dd></div>
      <div><dt>{tr("渠道真实度")}</dt><dd>{tr("按当日主动探测的最高验真分计算。95 分及以上另计 10，90 至 94 分另计 5，低于 90 分不加分。")}</dd></div>
      <div><dt>{tr("用户验真")}</dt><dd>{tr("关联站点的公开完整验真每次达到 85 分且型号吻合加 1 点。快测、私密报告和免令牌自测不计入。")}</dd></div>
      <div><dt>{tr("星级评价")}</dt><dd>{tr("五星加 20，四星加 10，三星不变，二星扣 10，一星扣 20。")}</dd></div>
      <div><dt>{tr("每月调整")}</dt><dd>{tr("每月 1 日按上月末热度调整。达到 10 万扣 1 万，达到 1 万且不足 10 万扣 1,000。每月只扣一档。")}</dd></div>
    </dl>
    <h2>{tr("刷热度如何处理？")}</h2>
    <p>{tr("访问量异常增长时提醒站长并转交人工复核，预警期间不扣热度。")}</p>
    <p>{tr("首次查实仅撤销异常当日的访问热度，保留其他来源的热度。")}</p>
    <p>{tr("再次查实将冻结负热度，标记为不诚信服务商，降低综合排名并暂停广告和置顶优先权。")}</p>
    <figure className="heat-example">
      <bdi dir="ltr">offline.example</bdi>
      <strong><Flame size={20} fill="currentColor" aria-hidden="true"/>{tr("黑热度")} <bdi dir="ltr">−10,256</bdi></strong>
      <Badge className="heat-warning"><ShieldAlert size={14} aria-hidden="true"/>{tr("不诚信服务商")}</Badge>
      <figcaption>{tr("例如，查实时为 10,256，处置后显示为 −10,256。重复处置不会恢复正值。")}</figcaption>
    </figure>
    <aside><ShieldAlert size={17}/><div>{tr("平台不颁发“诚信服务商”标识，也不为任何服务商担保。没有违规标记不代表交易安全，任何服务商都可能停运或失联。")}</div></aside>
    <p>{tr("如有异议，站长可通过工单提交流量来源和推广记录，申请复核。")} <Link className="read-link" to="account/support">{tr("联系我们")}<ChevronRight size={14}/></Link></p>
    <p>{tr("处置期间继续记录正常活动。超级管理员或系统主复核撤销后，按原始记录重新计算热度。")}</p>
  </>
}
function PositionRules(){
  return <>
    <aside><ShieldAlert size={17}/><div>{tr("暂不新增广告位。已开通的广告在有效期内继续展示，管理员置顶也保留。热度不可购买。")}</div></aside>
    <h2>{tr("自然排名")}</h2>
    <p>{tr("综合排名按近 7 天的表现计算。最新上架按首次收录时间排列，口碑按有效星级排序，热度按当前余额排序。")}</p>
    <p>{tr("自然排名按最新采样重算。")}{tr("固定域名顺序，刷新页面后排名保持稳定")}</p>
    <RankingMethod/>
    <h2>{tr("广告排名适用范围")}</h2>
    <p>{tr("首页和服务商库的默认列表与热度降序列表先展示有效广告（最多 5 家），再展示管理员置顶，随后按自然排名排列。验真降序仅在同分时采用这一优先顺序。")}</p>
    <p>{tr("三家真实度都是 100 时，广告站可在同分组排第一。若其降至 99，则排在两家 100 之后。")}</p>
    <p>{tr("广告和置顶不改变综合得分，也不影响最新上架、口碑、可用率、升序排列或排行榜、可用性、检测报告页面。")}</p>
  </>
}
function ReviewRules(){
  return <>
    <h2>{tr("发布评价")}</h2>
    <p>{tr("请根据实际体验评价。同一站点可多次发布，发布后不能修改。请勿提交重复数字、无意义内容、广告或他人的隐私。")}</p>
    <p>{tr("每条评价最多上传 3 张图片，每张不超过 3 MB。回复会标明回复对象。")}</p>
    <h2>{tr("身份与利益关系")}</h2>
    <p>{tr("站长和商家可参与评价。只有已认证的被评站点站长显示站长认证。同类站点的站长评价会标注同行关系，商家身份本身不会触发此标注。平台人员统一标注“官方”。")}</p>
    <h2>{tr("举报与申诉")}</h2>
    <p>{tr("可在评价旁举报，站长可申请复核。审核保留原文和星级，可将权重降至 50% 或不计入评分，热度随权重调整。")}</p>
    <p>{tr("口碑为有效星级的加权平均值。连续或累计 10 条低于 3 星的评价会进入风控中心，交由管理员核查。")}</p>
  </>
}
function Certification(){
  return <>
    <h2>{tr("提交收录")}</h2>
    <p>{tr("提交收录不会授予管理权限。未完成认证或他人通过归属核验后，站点可能从你的管理列表移除。")}</p>
    <p>{tr("任何人都可提交站点的支付和售后信息。为防止冒用，只有认证站长可提交公开联系方式。")}</p>
    <h2>{tr("认领站点")}</h2>
    <p>{tr("通过 DNS TXT、网站文件或网页徽章证明域名归属。点击检查后系统自动核验，通过即生效。")}</p>
    <p>{tr("认领成功后，账号获得“认证站长”标识，站点显示“官方入驻”。这两项标识仅说明站点归属已核实。")}</p>
    <p>{tr("通过审核后可维护站名、图标、联系方式和分组可见性。域名和结算币种不能自行修改。")}</p>
    <h2>{tr("企业与商家认证")}</h2>
    <p>{tr("提交营业执照副本、经办人身份证正反面和联系方式。委托办理还需企业授权书。企业或商家认证不授予站点管理权。")}</p>
    <p>{tr("认证后系统分配商家昵称，仅可修改一次。修改头像和签名不占用次数。")}</p>
    <p>{tr("选图后，系统会自动添加本站企业认证水印。请核对预览，提交后审核人员将看到同一份图片。")}</p>
    <Link to="account/company" className="read-link">{tr("提交企业认证")}<ChevronRight size={15}/></Link>
  </>
}
function Terms(){
  return <>
    <h2>{tr("服务范围")}</h2>
    <p>{tr("本站展示服务商资料、报价、检测结果与用户评价。使用服务前请阅读相关规则。第三方交易由你与服务商自行约定。")}</p>
    <h2>{tr("数据来源")}</h2>
    <p>{tr("服务商资料与报价主要来自公开网络，也包括站方和用户提交的信息。检测数据来自获准的采样。资料可能滞后，交易前请向服务商核实。")}</p>
    <p>{tr("如发现资料有误或涉及侵权，请通过“联系我们”提交页面链接和相关证明。平台核实后会更正或移除相关内容。")} <Link to="account/support" className="read-link">{tr("联系我们")}<ChevronRight size={15}/></Link></p>
    <h2>{tr("账号与内容")}</h2>
    <p>{tr("妥善保管登录凭据，仅提交有权使用的资料。不得冒用身份、操纵排名、侵害他人权益或干扰检测。")}</p>
    <p>{tr("请根据实际体验评价。同一站点可多次发布，发布后不能修改。请勿提交重复数字、无意义内容、广告或他人的隐私。")}</p>
    <h2>{tr("模型验真")}</h2>
    <p>{tr("仅检测你有权使用的接口。请求会发送至所选服务商并可能产生费用，实际用量与费用请核对上游账单。")}</p>
    <p>{tr("评测结果仅代表指定型号、分组与时段。")} {tr("总分反映本次渠道检查结果，满分不证明型号。")}</p>
    <h2>{tr("第三方服务")}</h2>
    <p>{tr("平台不对第三方交易、资金安全或服务可用性提供任何担保。充值前请核对域名、价格、退款和开票条件。")}</p>
    <Link to="privacy" className="read-link">{tr("隐私政策")}<ChevronRight size={15}/></Link>
  </>
}
function Privacy(){
  return <>
    <h2>{tr("账号与个人资料")}</h2>
    <p>{tr("登录账号不对外展示。可在个人资料控制昵称、头像、签名、公开 ID 和加入时间的可见性。")}</p>
    <p>{tr("认证标识、公开 ID 以及已认证站点或企业名称始终可见。评价同类站点时会隐藏签名并提示同行关系。仅有商家或站长身份不会触发签名隐藏。")}</p>
    <h2>{tr("模型验真")}</h2>
    <p>{tr("个人 API Key 仅用于本次模型列表与验真请求，不写入数据库、日志或报告。专用探测凭据须另行授权并加密托管。")}</p>
    <aside><ShieldAlert size={17}/><div>{tr("请为个人验真创建限额、短期的专用令牌。测试结束后，请立即在服务商后台停用并删除该令牌。关闭页面不会使令牌失效。")}</div></aside>
    <p>{tr("如发现异常用量，请先停用令牌，保留脱敏的调用记录、时间和账单并联系平台核查。请勿发送完整密钥或在核实前断言盗用。")} <Link to="account/support" className="read-link">{tr("联系我们")}<ChevronRight size={15}/></Link></p>
    <p>{tr("个人验真报告默认永久保存，可撤回公开。未完成的检测仅自己可见。绘图结果和用量可能随报告展示。")}</p>
    <h2>{tr("核验资料")}</h2>
    <p>{tr("证件、联系人与核验说明加密保存，仅供授权审核人员查看。审核完成、申请撤回或待审满 30 天后清除。")}</p>
    <p>{tr("保留企业登记编号、名称、审核结论与操作记录用于防止重复认证和处理争议，证件不进入公开页面。")}</p>
    <h2>{tr("访问统计")}</h2>
    <p>{tr("平台使用会话和设备标识维持登录、去重与风控。语言偏好保存在本机，收藏保存在账号中。前往第三方网站后，适用对方的隐私政策。")}</p>
    <Link to="account/profile" className="read-link">{tr("个人资料")}<ChevronRight size={15}/></Link>
  </>
}
const articles={about:About,positions:PositionRules,heat:HeatRules,feedback:ReviewRules,certification:Certification,terms:Terms,privacy:Privacy}
export function Rulebook(){
  const {r}=useApp()
  const topic=r.page==="about"&&r.section==="heat"?"heat":r.page as Topic|"rules"
  const Body=topic==="rules"?null:articles[topic]
  return <section className="wrap page rulebook">
    <nav className="crumbs" aria-label={tr("当前位置")}>
      <Link to="">{tr("首页")}</Link><ChevronRight/>
      {topic==="rules"?<span aria-current="page">{tr("规则")}</span>:<><Link to="rules">{tr("规则")}</Link><ChevronRight/><span aria-current="page">{tr(rulePages[topic])}</span></>}
    </nav>
    {topic==="rules"?<>
      <h1>{tr("平台规则")}</h1>
      <ul className="rule-list">{topicKeys.map(k=>{
        const [Icon,description]=topics[k]
        return <li key={k}><Link to={k}><span><Icon size={19} aria-hidden="true"/></span>
          <div><strong>{tr(rulePages[k])}</strong><p>{tr(description)}</p></div>
          <PublicationDate topic={k}/>
          <ChevronRight size={16} aria-hidden="true"/>
        </Link></li>
      })}</ul>
    </>:Body&&<div className="rules-layout">
      <nav aria-label={tr("平台规则")}>{topicKeys.map(k=>{
        const [Icon]=topics[k]
        return <Link to={k} key={k} aria-current={k===topic?"page":undefined}><Icon size={16} aria-hidden="true"/>{tr(rulePages[k])}</Link>
      })}</nav>
      <article className="reading rule-text" key={topic}>
        <h1 id={topic} tabIndex={-1}>{tr(rulePages[topic])}</h1>
        <PublicationDate topic={topic as Topic}/>
        <Body/>
        <footer><Link to="rules"><ArrowLeft size={15}/>{tr("全部规则")}</Link>
          <button type="button" onClick={()=>window.scrollTo(0,0)}>{tr("回到顶部")}<ArrowUp size={14}/></button>
        </footer>
      </article>
    </div>}
  </section>
}

export function Footer(){
  const groups=[
    ["服务商库",[["providers","服务商库"],["models","模型库"],["ranking","排行榜"],["reports","检测报告"]]],
    ["接入指南",[["guide","接入指南"],["guide/ratio","了解分组倍率"],["verify","模型验真"],["offers","免费福利"]]],
    ["平台规则",[["rules","全部规则"],["about","评测方法"],["heat","热度规则"],["feedback","评价与申诉"]]],
    ["用户中心",[["account","用户中心"],["account/support","联系我们"],["submit","提交收录"],["account/merchant","站长中心"],["announcements","公告"]]]
  ] as const
  return <footer className="bottom site-footer"><div className="wrap footer-inner">
    <section className="footer-id">
      <Link to=""><Brand name={settings.branding.name}/></Link><strong>{subtitle()}</strong>
      <p>{tr(mode==="demo"?"当前展示的是样例服务商与历史数据。个人验真会真实请求你填写并授权的 HTTPS 接口，令牌不持久保存。":"评测结果仅代表指定型号、分组与时段。")}</p>
    </section>
    {groups.map(([title,links])=><nav key={title} aria-label={tr(title)}>
      <h2>{tr(title)}</h2>{links.map(([path,label])=><Link key={path} to={path}>{tr(label)}</Link>)}
    </nav>)}
    <section className="footer-end">
      <span>© {new Date().getFullYear()} {settings.branding.name}</span>
      <Link to="terms">{tr("用户协议")}</Link><Link to="privacy">{tr("隐私政策")}</Link><a href={href("supplier")}>{tr("供应商授权")}</a>
      <button type="button" onClick={()=>window.scrollTo(0,0)}>{tr("回到顶部")}<ArrowUp size={14}/></button>
    </section>
  </div></footer>
}
