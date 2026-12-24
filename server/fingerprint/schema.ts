import {z} from "zod"
import {tokenizerSchema} from "./tokenizer.ts"
import {protocolKey} from "../validation.ts"
import {aliasPattern} from "../../src/endpoint.ts"

const vector=(size:number)=>z.array(z.number().finite().min(-1e8).max(1e8)).length(size)
const matrix=(size:number)=>z.array(vector(size)).min(2).max(256)
const nuisance=(size:number)=>z.array(vector(size)).max(64)
const reference=z.object({
  id:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,99}$/),
  display_name:z.string().trim().min(1).max(120),family:z.string().regex(/^[a-z0-9_-]{1,40}$/),
  family_name:z.string().trim().min(1).max(60),counts:z.array(z.number().int().min(0).max(10000000)).length(355),
  aliases:z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  response_count:z.number().int().min(0).max(10000000).optional(),
  reference_samples:z.number().int().min(0).max(10000000).optional(),
  local:z.literal(true).optional()
})
const calibration=z.object({beta:z.number().finite().positive().max(100),cv_accuracy:z.number().min(0).max(1).optional()})
export const numericBankSchema=z.object({
  models:z.array(reference).min(2).max(256),
  robust:z.object({
    model_order:z.array(z.string().max(100)).min(2).max(256),
    hellinger:z.object({feature_mean:vector(355),feature_scale:vector(355),nuisance_basis:nuisance(355),centroids:matrix(355)}),
    ordered_blocks:z.object({weight:z.number().min(0).max(1),feature_mean:vector(74),feature_scale:vector(74),
      nuisance_basis:nuisance(74),centroids:matrix(74),environment_centroids:z.array(matrix(74)).max(64)})
  }),
  calibration:z.object({"1":calibration,"2":calibration,"3":calibration}),
  method:z.object({name:z.string().min(1).max(100),range:z.tuple([z.literal(1),z.literal(355)]),alpha:z.literal(.5),ordered_block_weight:z.number().min(0).max(1)}),
  minimum_valid_numbers:z.number().int().min(80).max(333)
}).superRefine((bank,ctx)=>{
  const ids=bank.models.map(model=>model.id),size=ids.length,r=bank.robust
  if(new Set(ids).size!==size||r.model_order.some((id,i)=>id!==ids[i])||r.model_order.length!==size)
    ctx.addIssue({code:"custom",message:"参考型号和矩阵顺序不一致"})
  if(r.hellinger.centroids.length!==size||r.ordered_blocks.centroids.length!==size||r.ordered_blocks.environment_centroids.some(env=>env.length!==size))
    ctx.addIssue({code:"custom",message:"参考矩阵数量与型号数量不一致"})
  if(bank.models.some(model=>model.counts.every(value=>value===0))||bank.method.ordered_block_weight!==r.ordered_blocks.weight||
    r.ordered_blocks.weight>0&&!r.ordered_blocks.environment_centroids.length)
    ctx.addIssue({code:"custom",message:"参考频数或顺序特征配置无效"})
  if(r.hellinger.feature_scale.some(value=>value<1e-12)||r.ordered_blocks.feature_scale.some(value=>value<1e-12))
    ctx.addIssue({code:"custom",message:"参考缩放参数必须为正数"})
})
export const fingerprintFileSchema=z.object({
  format:z.literal("relayscope-numeric-v1"),label:z.string().trim().min(1).max(100),
  source:z.url().max(300).refine(url=>url.startsWith("https://")&&!new URL(url).username&&!new URL(url).password&&!new URL(url).search,"来源须使用 HTTPS"),
  sourceCommit:z.string().regex(/^[a-f0-9]{40}$/),notice:z.string().trim().min(1).max(2000),
  upstream:z.object({repository:z.string().max(100),commit:z.string().regex(/^[a-f0-9]{40}$/),path:z.string().max(180)}).optional(),
  numeric:numericBankSchema,tokenizer:tokenizerSchema.optional()
}).strict()
export type NumericBank=z.infer<typeof numericBankSchema>
export type FingerprintFile=z.infer<typeof fingerprintFileSchema>

// Only server-created snapshots carry the sequences needed to reproject a
// local centroid after a bank update. The portable format remains aggregate-only.
export const captureIdentity=z.object({
  id:reference.shape.id,label:reference.shape.display_name.regex(/^[^\p{C}]+$/u),
  aliases:z.array(z.string().trim().max(100).regex(aliasPattern)).max(21),
  model:z.string().trim().max(80).regex(aliasPattern),protocol:protocolKey
}).strict()
const captured=captureIdentity.extend({
  capturedAt:z.number().int().positive(),
  samples:z.array(z.array(z.number().int().min(1).max(355)).min(80).max(512)).min(30).max(40)
})
export const storedBankSchema=fingerprintFileSchema.extend({
  local:z.object({baseLabel:fingerprintFileSchema.shape.label,items:z.array(captured).min(1).max(20)}).strict().optional()
})
export type LocalReference=z.infer<typeof captured>
export type StoredBank=z.infer<typeof storedBankSchema>
export type FingerprintBank=StoredBank&{id:string,checksum:string,createdAt:number}
