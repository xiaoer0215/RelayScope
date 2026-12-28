import {tr} from "./i18n"
import {NumberedHeading} from "./rule-heading"
import {fingerprintScoringNote} from "./report-rating"
import {brandName} from "./i18n"
import { ArrowRight, Info } from "lucide-react"
import { formatCount,providers,protocols,type Protocol } from "./data"
import {mode,settings} from "./config"
import {gptModelLabel} from "./gpt-models"
import {snapshot} from "./health"
import {RankingMethod} from "./leaderboard"
import {websiteRateNote,websiteSeconds} from "./monitor"
import { Link,useApp } from "./state"
import { Crumbs } from "./shared"

const manuals: Record<Protocol,string[]> = {
  openai:[tr("在客户端添加 OpenAI 兼容服务，选择 Chat Completions 格式。"),tr("把站点分组中的 Base URL 填入接口地址。若客户端自动附加 /v1，请只保留域名，避免路径重复。"),tr("在对应分组选择可用的模型标识。若未自动列出模型，可在模型管理中手动添加。")],
  responses:[tr("选择支持 Responses API 的编程分组，检查返回协议和可用模型。"),tr("在 Codex 的模型提供商设置中使用该分组的 Base URL，按客户端版本设置 Responses 格式。"),tr("选择分组页中的模型标识，先用一个短任务确认回复和工具调用能正常返回。")],
  anthropic:[tr("选择提供 Anthropic Messages 协议的分组，确认支持希望使用的 Claude 型号。"),tr("在 Claude Code 的本地配置中指定服务端地址。通常使用站点根地址，客户端会补齐 /v1/messages。"),tr("按分组资料指定模型标识。首次启动时可先用一条简单问答核对兼容性。")],
  google:[tr("先确认站点提供 Gemini 原生接口，并核对图片、音视频和文件大小限制。"),tr("在支持自定义服务端的 Gemini 客户端中填写站点的根地址。请求路径由客户端按模型和调用方法拼接。"),tr("使用分组支持的模型标识。先检查文字问答，再按需确认图片和工具调用。")]
}
export function Guide(){
  const {r}=useApp()
  const kind=r.guide
  const proto=kind!=="ratio"&&kind!=="basics"?kind:undefined
  return <article className="wrap page reading">
    <Crumbs label={tr("接入指南")}/>
    <h1>{tr("接入指南")}</h1>
    <nav className="guide-tabs" aria-label={tr("指南章节")}>
      {Object.entries({basics:tr("新手入门"),ratio:tr("分组倍率"),...Object.fromEntries(Object.entries(protocols).map(([k,v])=>[k,v.tool]))}).map(([k,title])=>
        <Link key={k} to={"guide/"+k} aria-current={kind===k?"page":undefined}>{title}</Link>)}
    </nav>
    {kind==="basics"?<>
      <h2>{tr("中转站和分组有什么关系？")}</h2>
      <p>{tr("中转站把多个模型的调用入口集中起来。一个站点可以设置多个分组，每个分组都有自己的模型范围、接口协议、计费倍率和使用限制。")}</p>
      <h3>{tr("先确认你的工具")}</h3>
      <p>{tr("同一个模型可以通过不同的协议调用。要用 Claude Code，先看分组是否支持 Anthropic Messages。要用 Codex，先看是否支持 OpenAI Responses。")}</p>
      <h3>{tr("再确认模型和限额")}</h3>
      <p>{tr("打开站点详情，找到所需的模型标识，检查并发数和 RPM。并发数代表能同时处理的请求数，RPM 代表每分钟允许的请求次数。")}</p>
      <h3>{tr("最后核对接入地址")}</h3>
      <p>{tr("客户端会根据协议拼接请求路径。把完整请求路径填进 Base URL 栏可能导致路径重复。以客户端文档和站点的对应分组说明为准。")}</p>
      <Link className="read-link" to="providers">{tr("查看服务商分组")}<ArrowRight/></Link>
    </>:kind==="ratio"?<>
      <h2>{tr("怎么看分组倍率？")}</h2>
      <p>{tr("分组倍率是站点在自身计费基准上使用的乘数。先找到这个站对相同模型、同类请求的基础消耗，再看使用哪个分组。")}</p>
      <div className="example"><h3>{tr("以一次请求为例")}</h3>
        <p>{tr("假设云帆 API 对某个请求的基础消耗是 100 点，使用倍率为 1.2× 的 Claude 编程组，按这个示例规则会消耗 120 点。")}</p>
        <strong>{tr("100 点 × 1.2 = 120 点")}</strong></div>
      <h3>{tr("模型价格")}</h3>
      <p>{tr("标准价 = 模型基价 × 分组倍率")}</p>
      <p>{tr("充值后人民币成本 = 美元标准价 × 充值比例。再除以参考汇率得到美元成本。")}</p>
      <p>{tr("1:1 表示 1 元人民币可购买 1 美元额度，1:6.7 表示需要 6.7 元。官方价只按参考汇率换算。")}</p>
      <p>{tr("按标准文本、短上下文和未缓存输入估算。实际扣费以服务商账单为准。")}</p>
      <h3>{tr("1.0× 说明什么？")}</h3>
      <p>{tr("这表示按当前站点的基础规则扣除额度。各站的基础消耗、充值单位、缓存规则都可能不同。单看倍率无法得出跨站费用结论。")}</p>
      <h3>{tr("为什么有些分组显示「未公布」？")}</h3>
      <p>{tr("站方未公开资料或资料尚待核对时，倍率会标为未公布。请在使用前查看站方说明。")}</p>
      <Link className="read-link" to="providers?protocol=anthropic">{tr("查看编程分组")}<ArrowRight/></Link>
    </>:proto&&<>
      <h2>{protocols[proto].tool} {tr("接入要点")}</h2>
      <p>{tr("所需协议为")} {tr(protocols[proto].title)}{tr("。请确认客户端版本支持自定义服务地址。")}</p>
      <ol>{manuals[proto].map((step,i)=><li key={step}><span>{i+1}</span>{step}</li>)}</ol>
      <Link className="read-link" to={"providers?protocol="+proto}>{tr("查看支持此协议的服务商")}<ArrowRight/></Link>
    </>}
    <div className="attention"><Info size={17}/><p>{tr("请核对服务商域名，在可信客户端中配置密钥。不要将密钥放入网址或服务商资料。")}</p></div>
  </article>
}
export function About(){
  const gpt=settings.gptFingerprint
  return <>
    <h2>{tr("这里可以查到什么？")}</h2><p>{brandName()} {tr("帮助开发者选择 AI API 服务商。先确认工具所需的模型与协议，再看对应分组的倍率、调用表现和历史故障。")}</p>
    <NumberedHeading number={1} title={tr("资料范围")}/><p>{tr("当前收录")} {formatCount(providers.length)} {tr("家服务商。")}{mode==="demo"?tr("当前目录和历史指标为样例数据，.example 域名无法真实访问。个人验真仍会真实请求你填写并授权的 HTTPS 接口，令牌不会持久保存。"):tr("服务商资料与报价主要来自公开网络，也包括站方和用户提交的信息。检测数据来自获准的采样。资料可能滞后，交易前请向服务商核实。")}{tr("模型与工具名称用于说明兼容范围。")}</p>
    <NumberedHeading number={2} title={tr("阅读倍率")}/><p>{tr("每家站点的基础扣费规则各自独立。倍率只对该站内的计费基准生效。未公布的字段会单独注明，破折号表示暂无资料。")}</p>
    <NumberedHeading number={3} title={tr("官网和 API 分别记录")}/>
    <p>{tr("官网记录页面能否正常访问。API 记录指定分组和模型能否返回有效回复。没有筛选条件时，优先展示最近有公开验真或有效采样的模型。搜索特定模型或从模型库进入时，页面会显示所选模型的监测结果。站点监测记录还可切换分组与模型。一次成功仅能说明这个分组里的该模型在当时能返回内容。")}</p>
    <NumberedHeading number={4} title={tr("状态柱怎么读？")}/>
    <p>{tr("数据截至")} {snapshot}{tr("。近 24 小时每格 1 小时，近 7 天每格 7 小时，近 30 天每格 24 小时。点选时间柱可查看采样明细。")}</p>
    <p>{tr("官网每小时检测一次。响应时间不超过 {{limit}} 秒为绿色，超过 {{limit}} 秒且不足 {{red}} 秒为橙色，达到 {{red}} 秒或访问失败为红色。达到 {{timeout}} 秒视为超时。浅蓝色表示未采样。",websiteSeconds)}</p>
    <NumberedHeading number={5} title={tr("在线率、可用率与采样覆盖")}/>
    <p>{tr(websiteRateNote)}</p>
    <p>{tr("API 可用率为成功次数除以有效采样次数。缺测只影响覆盖率，API 返回 HTTP 200 但回复为空也计为失败。")}</p>
    <NumberedHeading number={6} title={tr("如何使用排序？")}/>
    <p>{tr("综合排名按近 7 天的表现计算。最新上架按首次收录时间排列，口碑按有效星级排序，热度按当前余额排序。")} {tr("首页和服务商库的默认列表与热度降序列表先展示有效广告（最多 5 家），再展示管理员置顶，随后按自然排名排列。验真降序仅在同分时采用这一优先顺序。")} <Link newTab className="read-link" to="positions">{tr("展示口径")}</Link></p>
    <NumberedHeading number={7} title={tr("监测有何局限？")}/><p>{tr("这里的模型名表示请求时使用的标识。即使接口按预期返回内容，也不能据此确认上游模型身份或判断回答质量。不同时间和网络条件下的结果可能不同。")}</p>
    <NumberedHeading number={8} title={tr("排行榜如何计算？")}/><RankingMethod/>
    <NumberedHeading number={9} title={tr("渠道真实度")} id="identity"/><p>{tr("快速验真核对数值指纹和渠道表现。完整体检增加任务能力，深度检测还核对多轮对话与缓存。能力快测不判断型号。")}</p>
    <p>{tr("本站采用掺水的数值判定和渠道计分规则。不同部署的厂商专项检查可能不同，请对照报告中的实际计分项。")}</p>
    <p>{tr("默认每批采样 3 次，最多 10 次。目标型号权重达到 90% 或其他型号达到 99.9% 时提前停止。")}</p>
    <p>{tr("至少需要 3 组有效回复。首选权重低于 60% 时证据不足。达到 60% 时，目标型号领先则吻合，其他型号领先需复核，达到 99.9% 才提示疑似替换。")}</p>
    <p>{tr("渠道真实度满分 100，反映本次接口检查结果。候选百分比是样本库内的相对权重。免令牌自测与 API 验真使用同一套数值样本。")}</p>
    <p>{tr(fingerprintScoringNote)} {tr("先按权重分配 100 分，余下分数依小数余数从大到小补齐。各项按原始得分比例折算，取整数后相加。")}</p>
    <section className="gpt-rule-details" aria-label={tr("GPT 指纹规则")}>
      <strong>{tr("GPT 指纹规则")}</strong>
      <p>{tr("两条规则独立生效，仅适用于已通过身份核对的完整 GPT 具体型号检测。所测型号须排名第一且权重至少为 60%，样本达标，证据无冲突。")}</p>
      <p>{tr("所测型号自身权重高于 90% 时免扣指纹分")} · <b>{tr(gpt?.waiveAbove90?"已启用":"未启用")}</b></p>
      <p>{tr("相近型号配对")} · <b>{tr(gpt?.pairs.length?"已启用":"未启用")}</b>{" "}{tr("前两名须与一组配对完全一致，包含所测型号，且合计权重至少为 90%，才可免扣指纹分。")}</p>
      {!!gpt?.pairs.length&&<ul>{gpt.pairs.map(([a,b])=><li key={a+"|"+b}><bdi dir="ltr">{gptModelLabel(a)} / {gptModelLabel(b)}</bdi></li>)}</ul>}
      <p>{tr("配对反映回答特征相近，不能证明任务理解能力相同或确认上游来源。")} {tr("仅数值指纹按满分计，实测权重和其他检测项保持不变。")}</p>
    </section>
    <p>{tr("核对系列时会合并同系列的候选权重和逐条结果，不能据此确认具体版本。")}</p>
    <NumberedHeading number={10} title={tr("鹈鹕降智测试")}/>
    <p>{tr("平台独立检查车轮、脚踏、翻转和喙囊，判断本次绘图是否有降智迹象。")} {tr("根据 SVG 几何和动作抽样，无法核实的项目不算失败。模型自评不参与判断。")}</p>
    <NumberedHeading number={11} title={tr("哪些信息会保留？")}/><p>{tr("个人验真永久保留脱敏结果。公开报告可分享，私密报告不关联服务商。平台不保存个人令牌或原始回复。专用探测账号和令牌需单独授权托管。")}</p>
    <Link newTab className="read-link" to="privacy">{tr("隐私政策")}<ArrowRight/></Link>
  </>
}
