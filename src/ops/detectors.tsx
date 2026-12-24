import {tr} from "../i18n"
import {detectorsFor,defaultNumericPlan,detectorDescriptions,type DetectorId,type DetectorDefinition} from "../detection"
import type {Suite} from "../verification"
import {Input} from "../ui/input"
import {FieldHelp} from "../ui/field-help"
import {Block} from "./context"

export function DetectorSettings({suite,update}:{suite:Suite,update:(value:Partial<Suite>)=>void}){
  const definitions=detectorsFor(suite),shared=new Set(["identity","protocol","stream","usage"])
  const change=(id:DetectorId,patch:Partial<DetectorDefinition>)=>update({detectors:definitions.map(item=>item.id===id?{...item,...patch}:item)})
  return <Block title={tr("检测项与执行预算")} help={tr("按型号独立配置。协议、标识和用量复用真实响应，不额外产生模型请求。")}>
    <div className="ops-scroll ops-records detector-settings min-w-0 [&_td]:align-middle"><table><thead><tr><th>{tr("检测项")}</th><th>{tr("启用")}</th><th>{tr("单次超时（秒）")}</th><th>{tr("请求预算")}</th><th>{tr("通过阈值（%）")}</th><th>{tr("警告阈值（%）")}</th></tr></thead>
      <tbody>{definitions.map(item=><tr key={item.id}><td><span className="field-help-title">
          <b>{tr(item.label)}</b><FieldHelp label={tr(item.label)} text={tr(detectorDescriptions[item.id])}/>
        </span><small>{item.id}</small></td>
        <td data-field={tr("启用")}><input type="checkbox" aria-label={tr("启用检测项")+" "+tr(item.label)} checked={item.enabled} onChange={event=>change(item.id,{enabled:event.target.checked})}/></td>
        <td data-field={tr("单次超时（秒）")}>{shared.has(item.id)?tr("共享响应"):<Input type="number" min={1} max={300} required aria-label={tr("超时")+" "+tr(item.label)} value={item.timeoutMs/1000} onChange={event=>change(item.id,{timeoutMs:Number(event.target.value)*1000})}/>}</td>
        <td data-field={tr("请求预算")}>{shared.has(item.id)||item.id==="access"?"—":<Input type="number" min={!item.enabled?0:item.id==="numeric"?(suite.numeric?.samples??3):item.id==="tokenizer"?6:item.id==="ability"?3:0} max={item.id==="tokenizer"?14:100} required aria-label={tr("请求预算")+" "+tr(item.label)} value={item.requestBudget} onChange={event=>change(item.id,{requestBudget:Number(event.target.value)})}/>}</td>
        <td data-field={tr("通过阈值（%）")}>{item.id==="numeric"?tr("见采样规则"):<Input type="number" min={item.id==="tokenizer"?75:0} max={100} step="any" required aria-label={tr("通过阈值")+" "+tr(item.label)} value={Number((item.passThreshold*100).toFixed(4))} onChange={event=>change(item.id,{passThreshold:Number(event.target.value)/100})}/>}</td>
        <td data-field={tr("警告阈值（%）")}>{item.id==="numeric"||item.id==="tokenizer"?"—":<Input type="number" min={0} max={Number((item.passThreshold*100).toFixed(4))} step="any" required aria-label={tr("警告阈值")+" "+tr(item.label)} value={Number((item.warningThreshold*100).toFixed(4))} onChange={event=>change(item.id,{warningThreshold:Number(event.target.value)/100})}/>}</td>
      </tr>)}</tbody></table></div>
  </Block>
}
export function numericFor(suite:Suite){return {...defaultNumericPlan,...suite.numeric,referenceMode:suite.numeric?.referenceMode??(suite.numeric?.referenceIds.length?"manual":"auto") as "manual"|"auto"}}
