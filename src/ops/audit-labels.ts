import type {ActivityRecord} from "../contracts"
import {permissions,roleNames} from "../access"
import {offerTypes,stageNames} from "../community"
import {formatBalance} from "./currency"
import {grantSummary} from "../grant-summary"
import {localizedBankLabel,tr} from "../i18n"
import {accountPageOptions,publicPageOptions} from "../page-visibility"
import {providerNames} from "../sign-in-policy"
import {challengeLabels} from "./auth"
import {modelCheckLabel} from "./model-label"

const pages={...publicPageOptions,...accountPageOptions}
const resources=new Map([
  ["创建管理账号","工作台"],["刷新公开资料","目录"],["更新排名规则","平台配置"],["更新全局探测频率","平台配置"],
  ["本机数据库切换正式逻辑","保留既有目录与账号"],["初始化样例服务商资料","本机样例目录"],["初始化演示库","本地样本"],["导入旧站资料","旧站目录"]
])
const label=(labels:Record<string,string>,key:string)=>Object.hasOwn(labels,key)?tr(labels[key]):key

// Only parse system-generated summaries for the corresponding event. Notes, names and message bodies stay verbatim.
function summaryText({operation,summary,resource}:ActivityRecord,modelNames:Map<string,string>){
  const parts=summary.split(" · ")
  switch(operation){
    case "新增服务商":case "编辑服务商":
      return summary.replace(/ · (\d+) 个分组 · (已展示|已隐藏)$/,(_,count,state)=>" · "+tr("{{count}} 个分组",{count})+" · "+tr(state))
    case "更新分组展示":
      return summary.replace(/^展示 (\d+) 个，隐藏 (\d+) 个$/,(_,shown,hidden)=>tr("展示 {{shown}} 个，隐藏 {{hidden}} 个",{shown,hidden}))
    case "更新型号目录":
      return summary.replace(/^新增 (\d+) 个型号及独立验真方案$/,(_,count)=>tr("新增 {{count}} 个型号及独立验真方案",{count}))
    case "更新排名规则":
      return summary.replace(/^验真、稳定性权重 /,()=>tr("验真、稳定性权重")+" ")
    case "调整管理权限":{
      const [role,sections]=summary.split(" ")
      return [label(roleNames,role),sections?.split(",").map(key=>label(permissions,key)).join(", ")].filter(Boolean).join(" · ")
    }
    case "更新登录与安全设置":
      return parts.map(part=>{
        const [setting,value]=part.replace(/^Email registration /,"email ").split(" ")
        if(!value)return part
        const state=value==="off"?tr("已关闭"):value==="on"?tr("已启用"):value.split(",").map(key=>label(setting==="OAuth"?providerNames:challengeLabels,key)).join(", ")
        return (setting==="email"?tr("邮箱注册"):setting)+" "+state
      }).join(" · ")
    case "更新网站设置":
      return parts.map((part,i)=>{
        if(!i)return part
        const page=part.match(/^(隐藏|显示) (\S+)$/)
        if(page)return tr(page[1])+" "+label(pages,page[2])
        const source=part.match(/^默认监测来源 (在线率|API 调用)$/)
        if(source)return tr("默认监测来源")+" "+tr(source[1])
        return ["修改页脚说明","恢复默认页脚说明"].includes(part)?tr(part):part
      }).join(" · ")
    case "申请发布活动":case "活动上架":case "活动停用":case "撤回活动":
      return [label(offerTypes,parts[0]),...parts.slice(1)].join(" · ")
    case "提交企业认证":return label({enterprise:"企业认证",merchant:"商家认证"},summary)
    case "审核企业认证":return label(stageNames,summary)
    case "已绑定快捷登录":case "已解除快捷登录绑定":case "快捷登录注册":return label(providerNames,summary)
    case "复核评价计分":return [tr(parts[0]),...parts.slice(1)].join(" · ")
    case "发布验真方案":
      return summary.replace(/^(.*) (v\d+) · (启用|暂停)$/,(_,title,version,state)=>
        modelCheckLabel(title,modelNames.get(resource)??"")+" "+version+" · "+tr(state))
    case "个人模型验真":
      if(parts.length===2)return [parts[0]==="自定义模型"?tr(parts[0]):parts[0],modelCheckLabel(parts[1],parts[0])].join(" · ")
      return summary
    case "切换数值参考库":case "发布自采数值参考":case "移除自采数值参考":
      return summary.replace(/^(.*) · 既有报告保留原快照$/,(_,bank)=>localizedBankLabel(bank)+" · "+tr("既有报告保留原快照"))
    case "导入数值参考库":case "同步 Dubias 数值参考库":
      return summary.replace(/^(.*) · (\d+) 个参考型号$/,(_,bank,count)=>localizedBankLabel(bank)+" · "+tr("{{count}} 个参考型号",{count}))
    case "更新 GPT 指纹规则":
      return summary.replace(/目标权重 > 90% 免扣(开启|关闭) · 相近型号 (\d+) 组/,(_,state,count)=>
        tr("目标权重 > 90% 免扣{{state}} · 相近型号 {{count}} 组",{state:tr(state),count}))
    case "更新模型价格":case "更新型号发布日期":case "更新官方报价":
      return parts.map(part=>part.startsWith("发布日期 ")?tr("发布日期")+" "+tr(part.slice(5)):part==="未配置"?tr(part):part).join(" · ")
    case "更新全局探测频率":
      return summary.replace(/^从 (\d+) 小时调整至 (\d+) 小时$/,(_,from,to)=>tr("从 {{from}} 小时调整至 {{to}} 小时",{from,to}))
    case "接入授权探测令牌":case "商家授权主动检测":
      return parts.map((part,i)=>i<(operation==="商家授权主动检测"?1:3)?part:tr(part)).join(" · ")
    case "调整自动验真方案":
      return summary.split(" → ").map(scope=>scope.replace(/^(.+?)(?:（(每轮|每 24 小时)）)?$/,(_,name,interval)=>
        tr(name)+(interval?" ("+tr(interval)+")":""))).join(" → ")
    case "供应商主动探测":return grantSummary(summary)
    case "清理公开个人验真报告":
      return summary.replace(/^删除 (\d+) 份公开报告$/,(_,count)=>tr("删除 {{count}} 份公开报告",{count}))
    case "充值到账":return summary.replace(/^(\d+) 分$/,(_,amount)=>formatBalance(Number(amount)))
    case "初始化样例服务商资料":
      return summary.replace(/^(\d+) 家站点资料$/,(_,count)=>tr("{{count}} 家站点资料",{count}))
    case "初始化演示库":
      return summary.replace(/^(\d+) 家服务商，(\d+) 份模型验真记录$/,(_,count,checks)=>tr("{{count}} 家服务商，{{checks}} 份模型验真记录",{count,checks}))
    case "导入旧站资料":
      return summary.replace(/^(\d+) 家服务商，(\d+) 份申请，(\d+) 份加密账号$/,(_,sites,applications,accounts)=>
        tr("{{sites}} 家服务商，{{applications}} 份申请，{{accounts}} 份加密账号",{sites,applications,accounts}))
    case "创建管理账号":case "编辑用户资料":case "重置登录密码":case "恢复用户":case "停用用户":case "回复工单":
    case "撤销导入官方报价":case "本机数据库切换正式逻辑":case "撤销供应商授权":
      return parts.map(part=>tr(part)).join(" · ")
    case "更新报价仓库":return summary==="已关闭"?tr(summary):summary
    default:return summary
  }
}

export function auditDisplay(row:ActivityRecord,modelNames:Map<string,string>){
  const {actor,resource,operation,summary}=row
  const displayActor=["系统","本机迁移","前台用户","认证商家","供应商","支付回调"].includes(actor)?tr(actor):actor
  const displayResource=resources.get(operation)===resource?tr(resource):resource
  return {time:row.time,actor:displayActor,operation:tr(operation),resource:displayResource,summary:summaryText(row,modelNames),
    source:[actor,operation,resource,summary].join(" ")}
}
