import {ArrowLeft,ArrowUp,ChevronRight,ClipboardCheck,ClipboardList,FileText,Flame,Gift,KeyRound,LockKeyhole,Scale,ShieldAlert,TestTubeDiagonal} from "lucide-react"
import {Brand} from "./visuals"
import {settings,mode} from "./config"
import {isPageHidden} from "./page-visibility"
import {Link,useApp} from "./state"
import {href,subtitle,tr} from "./i18n"
import {rulePages} from "./public-paths"
import {About} from "./resources"
import {RankingMethod} from "./leaderboard"
import {Badge} from "./ui/badge"
import {NumberedHeading} from "./rule-heading"

const topics={
  terms:[FileText,"服务范围、账号义务与风险边界","2026-12-23"],
  privacy:[LockKeyhole,"个人资料处理、公开范围与请求渠道","2026-12-23"],
  "account-rules":[ClipboardList,"账号安全、资料提交、评价与申诉","2026-12-23"],
  "owner-terms":[KeyRound,"认领、资料维护、企业认证与站长责任","2026-12-23"],
  "verification-rules":[TestTubeDiagonal,"个人验真、持续探测、凭据和报告","2026-12-23"],
  "offer-rules":[Gift,"福利发布、领取次数与试用限制","2026-12-23"],
  positions:[Scale,"价格、排名、热度与展示边界","2026-12-23"],
  about:[ClipboardCheck,"评测方法与资料来源","2026-12-21"]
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
      <div><dt>{tr("星级评价")}</dt><dd>{tr("五星加 20，四星加 10，三星不变，二星扣 10，一星扣 20。")} {tr("同行和本站站长的评价不参与计分。")}</dd></div>
      <div><dt>{tr("每月调整")}</dt><dd>{tr("每月 1 日按上月末热度调整。达到 10 万扣 1 万，达到 1 万且不足 10 万扣 1,000。每月只扣一档。")}</dd></div>
    </dl>
    <h3>{tr("异常热度如何复核")}</h3>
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
    <p>{tr("如有异议，站长可通过工单提交流量来源和推广记录，申请复核。")} <Link newTab className="read-link" to="account/support">{tr("联系我们")}<ChevronRight size={14}/></Link></p>
    <p>{tr("处置期间继续记录正常活动。超级管理员或系统主复核撤销后，按原始记录重新计算热度。")}</p>
  </>
}
function PositionRules(){
  return <>
    <NumberedHeading number={1} title={tr("第1条 计价方式")} id="prices"/>
    <p>{tr("目录价格按每百万 Token 展示，输入和输出分别计算。标准价等于型号美元基价乘以分组倍率。存在充值比例时，页面可另显示充值后的人民币成本和参考美元成本。")}</p>
    <p>{tr("充值比例 1∶R 表示购买 1 美元站内额度需要支付 R 元人民币。充值后人民币成本按美元标准价乘以 R 估算，参考美元成本再按页面展示的美元兑人民币参考汇率换算。展示值会四舍五入，较小金额可能显示为小于 0.01。")}</p>
    <p>{tr("官方价比较只在有可核实官方报价时进行，基价、官方报价和参考汇率有各自来源与更新时间。公开报价或汇率暂不可用、过期或未配置时，部分比较结果可能不显示。")}</p>
    <NumberedHeading number={2} title={tr("第2条 市场比价")}/>
    <p>{tr("市场比较按相同型号汇总其他站点的公开分组报价，并排除当前站点。每家站点在当前比较范围内只取最低报价。充值后价格只与已知充值比例的站点比较。")}</p>
    <p>{tr("Claude 型号按原始分组倍率分为 0.01–0.5×、0.7–1×、1.1–1.5× 和 1.6–3× 档位，档位端点包含在内，其他倍率不纳入比价。GPT 等其他型号按相同型号比较，不分倍率档。")}</p>
    <p>{tr("每条报价与适用同行报价的中位价比较，汇总取价差百分比的中位数。可比站点不足时不推测市场价。")}</p>
    <NumberedHeading number={3} title={tr("第3条 报价来源")}/>
    <p>{tr("页面可能结合平台型号目录、站点公开配置、站长提交资料、官方公开价格和第三方公开价表。资料与缓存可能滞后。实际价格会受到缓存命中、批处理、上下文长度、地区、优惠、税费及上游计费方式影响。")}</p>
    <p>{tr("这些价格用于选型和相对比较，不构成服务商报价、平台收费或账单承诺。实际扣费、可用性和退款条件应以服务商当时公布的规则及账单为准。")}</p>
    <aside><ShieldAlert size={17}/><div>{tr("暂不新增广告位。已开通的广告在有效期内继续展示，管理员置顶也保留。热度不可购买。")}</div></aside>
    <NumberedHeading number={4} title={tr("第4条 自然排名")}/>
    <p>{tr("综合排名按近 7 天的表现计算。最新上架按首次收录时间排列，口碑按有效星级排序，热度按当前余额排序。")}</p>
    <p>{tr("自然排名按最新采样重算。")}{tr("固定域名顺序，刷新页面后排名保持稳定")}</p>
    <RankingMethod/>
    <NumberedHeading number={5} title={tr("第5条 广告置顶")}/>
    <p>{tr("首页和服务商库的默认列表与热度降序列表先展示有效广告（最多 5 家），再展示管理员置顶，随后按自然排名排列。验真降序仅在同分时采用这一优先顺序。")}</p>
    <p>{tr("三家真实度都是 100 时，广告站可在同分组排第一。若其降至 99，则排在两家 100 之后。")}</p>
    <p>{tr("广告和置顶不改变综合得分，也不影响最新上架、口碑、可用率、升序排列或排行榜、可用性、检测报告页面。")}</p>
    <NumberedHeading number={6} title={tr("第6条 热度计算")} id="heat"/>
    <HeatRules/>
  </>
}
function ReviewRules(){
  return <>
    <h3>{tr("（一）发布评价")}</h3>
    <p>{tr("登录后可根据实际体验评价。同一账号可多次评价同一站点，每次发布都会新增记录，发布后不能修改或删除。请勿提交重复数字、无意义内容、广告、密钥或他人的隐私。")}</p>
    <p>{tr("每条评价最多上传 3 张 JPG、PNG 或 WebP 静态图片，单张不超过 3 MiB。平台会校验并重新编码图片。回复会标明回复对象，同一作者不能在同一条评价下重复发送相同回复。")}</p>
    <h3>{tr("（二）身份与利益关系")}</h3>
    <p>{tr("站长和商家可参与评价。只有已认证的被评站点站长显示站长认证。同类站点的站长评价会标注同行关系，商家身份本身不会触发此标注。平台人员统一标注“官方”。")}</p>
    <aside><Scale size={17} aria-hidden="true"/><div>
      <strong>{tr("同行和本站站长的评价不参与计分。")}</strong>
      <p>{tr("发布时，若评价者已认证的其他站点与本站有相同分类，该条评价标为同行评价。")}</p>
      <p>{tr("这两类评价保留原文和星级，计入公开评价条数。星级不影响口碑、排名或热度，也不触发低星预警。")}</p>
    </div></aside>
    <h3>{tr("（三）举报与申诉")}</h3>
    <p>{tr("登录后可在评价右侧举报。本站认证站长还可提交申诉，在站长中心查看进度。评价作者可以补充说明，但不能举报或申诉自己的评价。")}</p>
    <p>{tr("复核保留原文和星级。参与计分的评价可降至 50% 权重或不计分，热度同步调整。")}</p>
    <p>{tr("口碑为有效星级的加权平均值。连续或累计 10 条低于 3 星的评价会进入风控中心，交由管理员核查。")}</p>
  </>
}
function SubmissionRules(){
  return <>
    <h3>{tr("（一）提交与审核")}</h3>
    <p>{tr("任何访客或登录用户都可以提交尚未收录的站点资料。提交内容进入审核流程，不会自动创建站点管理权限或认证身份。")}</p>
    <p>{tr("请核实站点名称、域名、分组、结算币种、支付方式、充值比例、退款与开票说明等信息。公开详情以审核发布内容为准，空白信息不会被推定为已支持。")}</p>
    <h3>{tr("（二）真实性与公开范围")}</h3>
    <p>{tr("只能提交你有权公开的信息。请勿填写个人敏感信息、登录凭据、令牌或未获授权的内部资料。平台可要求补充说明、拒绝或更正明显不完整或不实的信息。")}</p>
    <p>{tr("公开联系方式仅可由已完成站点归属认证的站长维护。提交资料不代表平台认可服务商，也不保证收录、排名、交易安全或服务可用性。")}</p>
    <Link newTab to="owner-terms" className="read-link">{tr("站长协议")}<ChevronRight size={15}/></Link>
    <Link newTab to="account/support" className="read-link">{tr("联系我们")}<ChevronRight size={15}/></Link>
  </>
}
function AccountRules(){
  return <>
    <NumberedHeading number={1} title={tr("第1条 注册登录")}/>
    <p>{tr("请使用本人控制的邮箱或已启用的第三方登录方式注册和登录，并妥善保管密码、邮箱和授权设备。不得借用、买卖、出租账号或冒用他人身份。")}</p>
    <p>{tr("本站密码至少 10 位且不超过 160 位。账号安全设置可修改密码，修改后其他设备需要重新登录。")}</p>
    <p>{tr("GitHub、Google、LINUX DO 和 Telegram 登录按平台账号的稳定标识关联。邮箱相同不会自动合并账号；需要关联现有账号时，应先登录现有账号，再从账号安全设置绑定。")}</p>
    <p>{tr("解绑登录方式前，应确认至少保留一种仍可使用的登录方式。解绑后其他设备上的本站会话可能失效。发现账号异常时，请尽快修改密码、撤销不认识的登录绑定并联系平台。")}</p>
    <NumberedHeading number={2} title={tr("第2条 个人资料")}/>
    <p>{tr("公开 ID 由系统分配，普通用户不能自行修改。普通账号可设置昵称、头像、签名，并控制这些资料、加入时间和公开 ID 的可见性。认证标识、已认证站点或企业名称及页面操作所需的必要身份信息仍会显示。")}</p>
    <p>{tr("请勿使用冒充他人、误导身份或侵害他人权益的资料。收藏与账号关联，仅供本人登录后查看。收藏和个人验真报告不构成服务商背书或交易保障。")}</p>
    <NumberedHeading number={3} title={tr("第3条 提交收录")} id="submission"/>
    <SubmissionRules/>
    <NumberedHeading number={4} title={tr("第4条 评价申诉")} id="reviews"/>
    <ReviewRules/>
    <NumberedHeading number={5} title={tr("第5条 工单求助")}/>
    <p>{tr("通过支持工单提交问题时，请提供必要的页面链接、时间和脱敏证据，不要发送密码、完整 API Key、验证码或支付凭据。工单仅供处理该请求所需的授权人员查看。")}</p>
    <p>{tr("举报、申诉和支持请求会由平台按适用流程核查。提交申请不代表申请必然通过，也不代表相关内容会立即移除。平台不会在本规则中承诺未由功能支持的固定处理时限。")}</p>
    <NumberedHeading number={6} title={tr("第6条 余额积分")}/>
    <p>{tr("每日签到成功增加 10 积分。可用余额按人民币分记录，支付开通时可按每笔 1 至 1,000 元创建充值订单。充值到账以支付平台完成并通过本站签名校验为准；支付未开通时不能创建充值。")}</p>
    <p>{tr("余额可按 1 元兑换 100 积分，兑换完成后不可退回余额。积分、余额和订单明细以用户中心实际记录为准。退款、余额提现或积分折现功能未提供时，平台不承诺可通过本站办理。")}</p>
    <NumberedHeading number={7} title={tr("第7条 账号停用")}/>
    <p>{tr("为处理安全、滥用或违规风险，平台管理人员可按权限停用账号。停用期间该账号不能登录，公开评价可能隐藏，关联福利和探测托管授权可能被撤销。账号恢复后仍应重新核对相关功能状态。")}</p>
  </>
}
function OwnerTerms(){
  return <>
    <NumberedHeading number={1} title={tr("第1条 域名认领")}/>
    <p>{tr("申请站点管理权限前，须通过 DNS TXT、网站文件或网页徽章验证对该域名的控制。验证凭证自发起起有效 7 天；通过后自动确认归属并开通该站点的管理权限。")}</p>
    <p>{tr("域名验证只用于确认当前控制权，不证明企业主体资质、商标权、服务质量或与第三方的交易关系。请勿代表未获授权的主体认领站点。")}</p>
    <NumberedHeading number={2} title={tr("第2条 管理权限")}/>
    <p>{tr("站长只能管理已认证站点范围内的资料、分组可见性、福利和持续探测授权。域名和结算币种不能通过站长表单自行修改。")}</p>
    <p>{tr("站长应确保所提交和维护的资料真实、合法并与当前服务一致，及时更新联系方式、售后、支付和价格说明。不得冒用品牌、误导用户或发布无权公开的信息。")}</p>
    <NumberedHeading number={3} title={tr("第3条 资料维护")} id="profile"/>
    <p>{tr("认证站长可维护站点名称、同站 HTTPS 图标、客服联系方式、支付方式、充值比例、售后说明和分组可见性。域名和结算币种由平台处理，站长不能自行更改。")}</p>
    <p>{tr("支付方式、充值比例、退款和开票说明应真实、清楚并及时更新。有条件支持时应说明限制。未填写的信息会按页面状态展示，不应被宣传为明确支持。公开目录中的价格和政策可能来自站点公开页面或站长提交，用户交易前应向服务商核实适用条件。")}</p>
    <p>{tr("隐藏分组会从公开目录、报告列表、价格表和福利等页面移除该组，但不会自动撤销已经授予的持续探测授权。需要停止探测时，须在站长中心单独撤销授权。")}</p>
    <NumberedHeading number={4} title={tr("第4条 主体认证")} id="certification"/>
    <p>{tr("企业或商家认证用于核实提交主体和办理人关系，不替代站点域名认领，也不会授予站点管理权限。")}</p>
    <p>{tr("企业认证申请需填写企业名称、登记编号、法定代表人姓名、联系方式和核验说明，并提交营业执照副本及经办人身份证正反面。委托办理时，还需提交经办人资料和企业授权书。请只提交完成审核所需且有权提供的资料。")}</p>
    <p>{tr("证照图片会添加本站名称和用途水印，再加密保存。仅授权审核人员可以查看，查看操作会写入审计记录。")}</p>
    <p>{tr("审核完成、申请撤回或待审满 30 天后，证件、联系人和核验说明会清除。企业名称、登记编号、认证类别、审核结论及操作记录可能继续保留，用于防止重复认证和处理争议。认证标识只代表平台按当前资料完成了相应审核，不等于平台为企业、商家、商品或服务提供担保。商家昵称由系统分配，审核通过后仅可修改一次。")}</p>
    <NumberedHeading number={5} title={tr("第5条 专项授权")}/>
    <p>{tr("域名认领不会自动授予探测凭据或发布福利的权限。持续探测、官网采样、自动验真和福利试用均需在相应功能中另行选择范围并确认授权。站长应核对上游费用、数据公开范围和活动限制。")}</p>
    <p>{tr("探测和福利分别受对应条款约束。站长可撤销探测授权或活动，具体后果见检测须知与福利条款。")}</p>
    <NumberedHeading number={6} title={tr("第6条 归属变更")}/>
    <p>{tr("域名变更或站点归属认证撤销后，管理权限及关联的持续探测授权和福利可能被撤销，相关待处理申诉也会关闭。重新取得管理权限须重新验证域名归属。")}</p>
    <p>{tr("站长身份标识仅说明当前站点控制权已通过平台核验，不是对站点服务、付款安全或履约能力的背书。")}</p>
    <Link newTab to="account/company" className="read-link">{tr("提交企业认证")}<ChevronRight size={15}/></Link>
    <Link newTab to="verification-rules" className="read-link">{tr("检测须知")}<ChevronRight size={15}/></Link>
    <Link newTab to="offer-rules" className="read-link">{tr("福利条款")}<ChevronRight size={15}/></Link>
  </>
}
function Terms(){
  return <>
    <NumberedHeading number={1} title={tr("第1条 服务范围")}/>
    <p>{tr("本站展示服务商资料、报价、检测结果与用户评价。使用服务前请阅读相关规则。第三方交易由你与服务商自行约定。")}</p>
    <NumberedHeading number={2} title={tr("第2条 资料核实")}/>
    <p>{tr("服务商资料与报价主要来自公开网络，也包括站方和用户提交的信息。检测数据来自获准的采样。资料可能滞后，交易前请向服务商核实。")}</p>
    <p>{tr("如发现资料有误或涉及侵权，请通过“联系我们”提交页面链接和相关证明。平台核实后会更正或移除相关内容。")} <Link newTab to="account/support" className="read-link">{tr("联系我们")}<ChevronRight size={15}/></Link></p>
    <NumberedHeading number={3} title={tr("第3条 使用规范")}/>
    <p>{tr("妥善保管登录凭据，仅提交有权使用的资料。不得冒用身份、操纵排名、侵害他人权益、绕过访问限制或干扰平台与第三方服务。")}</p>
    <p>{tr("请根据实际体验评价。同一站点可多次发布，发布后不能修改。请勿提交重复数字、无意义内容、广告或他人的隐私。")}</p>
    <NumberedHeading number={4} title={tr("第4条 模型检测")}/>
    <p>{tr("仅检测你有权使用的接口。请求会发送至所选服务商并可能产生费用，实际用量与费用请核对上游账单。")}</p>
    <p>{tr("评测结果仅代表指定型号、分组与时段。")} {tr("总分反映本次渠道检查结果，满分不证明型号。")}</p>
    <NumberedHeading number={5} title={tr("第5条 外部服务")}/>
    <p>{tr("平台不对第三方交易、资金安全或服务可用性提供任何担保。充值前请核对域名、价格、退款和开票条件。")}</p>
    <NumberedHeading number={6} title={tr("第6条 条款更新")}/>
    <p>{tr("账号与社区、站长与商家、模型验真与探测、福利试用、价格排名与热度分别设有完整主题规则。请在使用相关功能前查看，相关规则说明各自适用条件、操作范围和风险。")}</p>
    <p>{tr("本页及专项规则会显示各自发布日期。功能、上游服务和适用要求变化时，平台会更新相关说明。具体交易、退款和开票条件仍由对应服务商与用户确认。")}</p>
    <Link newTab to="account-rules" className="read-link">{tr("社区守则")}<ChevronRight size={15}/></Link>
    <Link newTab to="owner-terms" className="read-link">{tr("站长协议")}<ChevronRight size={15}/></Link>
    <Link newTab to="verification-rules" className="read-link">{tr("检测须知")}<ChevronRight size={15}/></Link>
    <Link newTab to="offer-rules" className="read-link">{tr("福利条款")}<ChevronRight size={15}/></Link>
    <Link newTab to="positions" className="read-link">{tr("展示口径")}<ChevronRight size={15}/></Link>
    <Link newTab to="privacy" className="read-link">{tr("隐私政策")}<ChevronRight size={15}/></Link>
  </>
}
function VerificationRules(){
  return <>
    <NumberedHeading number={1} title={tr("第1条 授权范围")}/>
    <p>{tr("只对你有权使用的接口发起验真。检测请求会发送到所选上游服务商，并可能产生上游费用；实际用量和扣费以服务商账单为准。")}</p>
    <div className="credential-note">
      <p><strong>{tr("个人 API Key 仅用于本次检测所需的模型列表查询和检测请求，本站不会将其写入数据库、服务器日志或检测报告。")}</strong></p>
      <p>{tr("建议使用专门创建且设有额度限制的短期令牌；完成检测后，请立即到上游服务商后台撤销或删除。关闭本站页面不会自动使密钥失效。")}</p>
      <p><strong>{tr("我们欢迎基于事实的安全反馈，并会核查可验证的具体线索。对于缺乏事实依据、直接指称本站盗取 API Key 的说法，本站不予认可；对于无实质内容或反复提出且未提供新线索的问题，本站不作回应。")}</strong> <strong>{tr("若你仍担心 API Key 安全，建议不要使用本站个人检测功能，也不要提交真实 API Key。")}</strong></p>
    </div>
    <NumberedHeading number={2} title={tr("第2条 检测预算")}/>
    <p>{tr("快速验真用于采集基础渠道证据。标准验真还会执行所选能力检查。能力快测用于观察任务表现，不单独判断目标型号。可选的绘图、联网、缓存、工具或其他附加检查会增加请求。")}</p>
    <p>{tr("开始前请查看页面显示的预计请求数和费用区间，并在上游确认余额与计费方式。估算不构成费用上限。取消或超时不会撤销已经发送到上游的请求，也不能保证上游不计费。")}</p>
    <NumberedHeading number={3} title={tr("第3条 结果解读")}/>
    <p>{tr("按本次接口地址、型号、协议和可见分组选择检测范围。报告中的“用户自选”只表示用户指定了分组，不能单独证明令牌实际所属分组。")}</p>
    <p>{tr("报告反映指定型号、分组和时段内的检测证据。网关、协议、题库、样本和上游行为会影响结果。结果不证明厂商身份、后续可用性或交易安全，个人检测不参与综合排名。")}</p>
    <p>{tr("公开检测报告按分组和型号展示近 30 天最近一次实际 API 检测。没有实际检测记录的配置组合不会生成报告条目。历史报告只代表对应时间的观测结果，不证明服务当前可用。")}</p>
    <Link newTab to="about?section=identity" className="read-link">{tr("查看评分规则和证据限制")}<ChevronRight size={15}/></Link>
    <NumberedHeading number={4} title={tr("第4条 报告公开")}/>
    <p>{tr("个人验真完成后报告默认公开并长期保存。未完成的检测仅自己可见。公开报告可能显示检测结论、用量和安全转换后的图形结果。可在“我的检测”撤回公开；撤回不会自动删除平台记录，也不能保证第三方副本同步消失。")}</p>
    <NumberedHeading number={5} title={tr("第5条 持续探测")} id="probe"/>
    <ProbeRules/>
    <Link newTab to="privacy" className="read-link">{tr("隐私政策")}<ChevronRight size={15}/></Link>
  </>
}
function ProbeRules(){
  return <>
    <h3>{tr("（一）授权范围")}</h3>
    <p>{tr("认证站长可为自己管理的站点授权持续探测。授权应限定到明确的分组、型号、协议、线路和接口地址；授权不会覆盖未列出的目标或站点。")}</p>
    <p>{tr("提交授权前，请确认你有权代表站点使用该上游账号和接口，并已阅读服务商关于自动化请求和费用的条件。确认授权即允许平台按选定范围托管专用令牌、执行探测并公开探测结果。探测会消耗上游用量。")}</p>
    <p>{tr("认证站长需提供单独的专用 API Key，并确保上游账户有足够余额，或该密钥设有足以支持授权范围和计划频率的调用额度。本站没有统一的最低额度，也不代为充值；实际扣费由上游服务商计量。额度不足可能导致持续探测失败。")}</p>
    <p>{tr("可另行允许系统在采样时访问已认领站点官网，该访问不携带 API 令牌。也可勾选每次采样时执行该型号的验真方案，该方案每次最多发起 63 个请求。")}</p>
    <p>{tr("探测间隔由平台统一配置，可设为 1 至 168 小时。排程按当前间隔执行，错过的轮次不会集中补跑。")}</p>
    <h3>{tr("（二）凭据托管与变更")}</h3>
    <p>{tr("持续探测须使用另行授权的专用凭据。平台加密托管该凭据，仅按已确认的范围执行探测。请勿将个人验真令牌用于持续探测，也不要在公开资料、评价或工单中发送凭据。")}</p>
    <p>{tr("站长可以轮换凭据或撤销授权。撤销后停止后续探测并清除托管凭据。站点归属变更、域名变化、接口或授权目标变更也可能使原授权失效。隐藏分组本身不会撤销授权，需单独检查和撤回。")}</p>
  </>
}
function OfferRules(){
  return <>
    <NumberedHeading number={1} title={tr("第1条 发布资格")}/>
    <p>{tr("认证站长可发布有权提供的额度卡密和在线试用。请写明适用范围、数量和限制，审核通过后上架。")}</p>
    <p>{tr("每项活动可发放 1 至 100 份福利。在线试用每份可设 1 至 1,000 次调用，截止时间可选。每条试用消息最多 600 个字符。")}</p>
    <NumberedHeading number={2} title={tr("第2条 活动资料")}/>
    <p>{tr("每份卡密需提供独立的有效兑换码。在线试用须使用限额令牌，限定分组和型号。")}</p>
    <NumberedHeading number={3} title={tr("第3条 领取条件")}/>
    <p>{tr("领取和试用均需注册并登录。每个账号按活动规则限领一次或每月一次，按北京时间自然月计算。卡密须在对应服务商兑换。")}</p>
    <NumberedHeading number={4} title={tr("第4条 在线试用")}/>
    <p>{tr("本站使用站长提供的限额令牌调用该站点。上游令牌加密托管，不向领取用户公开，额度耗尽后停止试用。")}</p>
    <p>{tr("每次成功调用扣一次，失败退回次数。临时限流时可稍后重试。")}</p>
    <NumberedHeading number={5} title={tr("第5条 活动终止")}/>
    <p>{tr("站长撤回活动后，其他用户不能继续领取。已领取的卡密仍可查看；该活动的试用令牌会失效，不能再调用。到达活动截止时间、用完次数或站点权限失效后，相关试用也会停止。")}</p>
    <p>{tr("平台展示活动资料和领取状态，不替代服务商兑现福利或提供售后。发现兑换问题时，可保留活动页面和领取记录后联系服务商或平台支持。")}</p>
    <Link newTab to="owner-terms" className="read-link">{tr("站长协议")}<ChevronRight size={15}/></Link>
  </>
}
function Privacy(){
  return <>
    <NumberedHeading number={1} title={tr("第1条 账号资料")}/>
    <p>{tr("登录账号不对外展示。可在个人资料控制昵称、头像、签名、公开 ID 和加入时间的可见性。")}</p>
    <p>{tr("认证标识以及已认证站点或企业名称始终可见。评价同类站点时会隐藏签名并提示同行关系。仅有商家或站长身份不会触发签名隐藏。")}</p>
    <p>{tr("注册、登录、验证邮箱或重设密码时，平台会处理登录名、邮箱地址和密码凭据，用于账号访问与安全保护。密码以加盐摘要形式保存。邮箱验证码 10 分钟后失效。")}</p>
    <p>{tr("使用 GitHub、LINUX DO、Google 或 Telegram 登录时，认证由你选择的服务提供方处理。RelayScope 接收稳定的账号标识，并将其摘要与提供方名称一并保存，用于关联账号。")}</p>
    <p>{tr("充值时，平台向支付服务商发送订单号、金额和时间。平台记录支付结果、交易流水号及余额和积分变动，用于到账核对和处理异议。")}</p>
    <p>{tr("启用人机验证时，本站会把验证令牌和请求 IP 地址发送给 Cloudflare Turnstile，用于识别自动化操作。")}</p>
    <NumberedHeading number={2} title={tr("第2条 社区内容")}/>
    <p>{tr("评价、回复和配图可公开展示。举报和工单由授权人员处理。申诉理由和使用记录供提交申诉的站长及审核人员查看，处理意见对站长和评价作者双方可见。")}</p>
    <p>{tr("平台记录领取时间、活动和剩余次数，加密保存卡密与试用凭据。试用消息会转发给对应服务商，请勿输入隐私信息或密钥。")}</p>
    <NumberedHeading number={3} title={tr("第3条 检测数据")}/>
    <p>{tr("个人 API Key 仅用于本次模型列表与验真请求，不写入数据库、日志或报告。专用探测凭据须另行授权并加密托管。")}</p>
    <aside><ShieldAlert size={17}/><div>{tr("请为个人验真创建限额、短期的专用令牌。测试结束后，请立即在服务商后台停用并删除该令牌。关闭页面不会使令牌失效。")}</div></aside>
    <p>{tr("如发现异常用量，请先停用令牌，保留脱敏的调用记录、时间和账单并联系平台核查。请勿发送完整密钥或在核实前断言盗用。")} <Link newTab to="account/support" className="read-link">{tr("联系我们")}<ChevronRight size={15}/></Link></p>
    <p>{tr("完成后报告自动公开并永久保存，可在「我的检测」撤回公开。")} {tr("未完成的检测仅自己可见。绘图结果和用量可能随报告展示。")}</p>
    <p>{tr("管理员可按日期、型号、类型或去重条件清理报告。撤回公开只改变访问权限，不等于删除该报告记录。")}</p>
    <p>{tr("完成验真时，必要请求内容会发送给所选上游 AI 服务商；邮箱验证码由平台配置的邮件发送服务传送。登录服务、邮件服务及上游服务按各自隐私政策处理收到的信息。跳转到其他网站后，其隐私政策和处理规则适用。")}</p>
    <p>{tr("撤回报告公开只会改变报告在 RelayScope 的可见状态，不代表平台记录会立即删除，也无法保证第三方缓存或已复制内容同步移除。")}</p>
    <NumberedHeading number={4} title={tr("第4条 认证材料")}/>
    <p>{tr("证件、联系人与核验说明加密保存，仅供授权审核人员查看。审核完成、申请撤回或待审满 30 天后清除。")}</p>
    <p>{tr("保留企业登记编号、名称、审核结论与操作记录用于防止重复认证和处理争议，证件不进入公开页面。")}</p>
    <NumberedHeading number={5} title={tr("第5条 访问统计")}/>
    <p>{tr("平台使用必要 Cookie 维持登录和统计访问。为按日去重访问及计算热度，系统会根据请求 IP、随机设备 Cookie、可选的浏览器环境信息，以及登录后的账号标识计算 HMAC 标识。日度去重明细会在日期过后清理，按站点汇总的日计数可能为历史统计继续保留。设备 Cookie 最长可保存约 365 天。语言偏好保存在浏览器本机，收藏与账号关联。")}</p>
    <NumberedHeading number={6} title={tr("第6条 个人权利")}/>
    <p>{tr("你可以在个人资料中调整公开信息范围、移除头像或取消收藏，也可撤回已完成验真报告的公开分享。需要访问、更正或删除个人信息时，可通过联系我们提出；我们会核实请求并告知可处理范围。安全、防止滥用或争议处理所需记录可能仍需保留。")}</p>
    <p>{tr("当前没有自助账号注销或个人数据导出入口。你可以通过支持工单提出相关请求，平台核实后说明可处理的资料和保留限制。")}</p>
    <Link newTab to="account/support" className="read-link">{tr("联系我们")}<ChevronRight size={15}/></Link>
    <Link newTab to="account/profile" className="read-link">{tr("个人资料")}<ChevronRight size={15}/></Link>
  </>
}
const articles={terms:Terms,privacy:Privacy,"account-rules":AccountRules,"owner-terms":OwnerTerms,
  "verification-rules":VerificationRules,"offer-rules":OfferRules,positions:PositionRules,about:About}
export function Rulebook(){
  const {r}=useApp()
  const topic=r.page==="about"&&r.section==="heat"?"positions":r.page as Topic|"rules"

  const Body=topic==="rules"?null:articles[topic]
  return <section className="wrap page rulebook">
    <nav className="crumbs" aria-label={tr("当前位置")}>
      <Link to="">{tr("首页")}</Link><ChevronRight/>
      {topic==="rules"?<span aria-current="page">{tr("规则目录")}</span>:<><Link to="rules">{tr("规则目录")}</Link><ChevronRight/><span aria-current="page">{tr(rulePages[topic])}</span></>}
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
    ["接入指南",[["guide","接入指南"],["tools","工具导航"],["guide/ratio","了解分组倍率"],["verify","模型验真"],["offers","免费羊毛"]]],
    ["平台规则",[["rules","规则目录"],["account-rules","社区守则"],["owner-terms","站长协议"],["verification-rules","检测须知"],["offer-rules","福利条款"],["positions","展示口径"]]],
    ["用户中心",[["account","用户中心"],["account/support","联系我们"],["submit","提交收录"],["account/merchant","站长中心"],["announcements","公告"]]]
  ] as const
  return <footer className="bottom site-footer"><div className="wrap footer-inner">
    <section className="footer-id">
      <Link to=""><Brand name={settings.branding.name}/></Link><strong>{subtitle()}</strong>
      {settings.branding.footerNote?<p dir="auto">{settings.branding.footerNote}</p>:
        mode==="live"&&<p>{tr("评测结果仅代表指定型号、分组与时段。")}</p>}
      {mode==="demo"&&<p>{tr("当前展示的是样例服务商与历史数据。个人验真会真实请求你填写并授权的 HTTPS 接口，令牌不持久保存。")}</p>}
    </section>
    {groups.filter(([,links])=>links.some(([path])=>!isPageHidden(path,settings.branding.hiddenPages))).map(([title,links])=><nav key={title} aria-label={tr(title)}>
      <h2>{tr(title)}</h2>{links.map(([path,label])=><Link key={path} to={path}>{tr(label)}</Link>)}
    </nav>)}
    <section className="footer-end">
      <span>© {new Date().getFullYear()} {settings.branding.name}</span>
      <Link to="terms">{tr("用户协议")}</Link><Link to="privacy">{tr("隐私政策")}</Link><a href={href("supplier")}>{tr("供应商授权")}</a>
      <button type="button" onClick={()=>window.scrollTo(0,0)}>{tr("回到顶部")}<ArrowUp size={14}/></button>
    </section>
  </div></footer>
}
