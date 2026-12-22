import type data from "./index.json"
export interface Detector {readonly schema:"shared-detector-v2"}
export function parseNumbers(text:string):number[]
export function decodeDetector(bytes:Uint8Array):Detector
export function supportsSharedDetector(bank:typeof data,detector:Detector):boolean
export function analyzeSharedOutputs(outputs:{text:string,expected_count:number}[],bank:typeof data,detector:Detector,options:{allowPartial:boolean}):{
  prediction:string,decision:string,used_outputs:number,probability:number|null,
  results:{model:string,display_name:string,family:string,score:number,probability:number|null}[]
}
