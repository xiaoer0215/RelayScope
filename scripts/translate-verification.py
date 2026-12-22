import sys,os,json,re,time
from pathlib import Path
root=Path(__file__).resolve().parent.parent
os.chdir(root)
runtime=root/".runtime"
cache=runtime/"verification-localization"
cache.mkdir(exist_ok=True)
os.environ["TEMP"]=os.environ["TMP"]=str(runtime/"tmp")
os.environ["CUDA_CACHE_PATH"]=str(runtime/"tmp"/"cuda")
os.environ["CUDA_CACHE_DISABLE"]="1"
sys.path.insert(0,str(runtime/"translate_lib"))
sys.stdout.reconfigure(encoding="utf8")
dirs=list({p.parent for p in (runtime/"translation_gpu").rglob("*.dll")})
handles=[os.add_dll_directory(str(path)) for path in dirs]
os.environ["PATH"]=os.pathsep.join(map(str,dirs))+os.pathsep+os.environ["PATH"]
import sentencepiece,ctranslate2,opencc
english=json.loads((root/"scripts"/"verification-messages.json").read_text(encoding="utf-8"))
model_dir=Path(".runtime")/"language-m2m"
sp=sentencepiece.SentencePieceProcessor(model_proto=(model_dir/"sentencepiece.bpe.model").read_bytes())
try:
    translator=ctranslate2.Translator(str(model_dir),device="cuda",compute_type="int8_float32",intra_threads=3)
    print("translation device CUDA",flush=True)
except Exception as exc:
    translator=ctranslate2.Translator(str(model_dir),device="cpu",compute_type="int8",intra_threads=4)
    print("translation device CPU",type(exc).__name__,flush=True)
def translate(items,lang):
    source=[["__en__"]+sp.encode_as_pieces(text) for text in items]
    results=translator.translate_batch(source,target_prefix=[["__"+lang+"__"] for _ in items],
        beam_size=4,max_decoding_length=384,repetition_penalty=1.08,no_repeat_ngram_size=5,max_batch_size=800,batch_type="tokens")
    return [sp.decode_pieces(result.hypotheses[0][1:]).strip() for result in results]
def save(path,value):
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
translations={source:{"en":value,"zh-TW":opencc.OpenCC("s2t").convert(source)} for source,value in english.items()}
fallback=0
for lang in ["de","fr","ru","vi","ja","ar","hi"]:
    path=cache/(lang+".json")
    out=json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    items=[source for source in english if source not in out]
    for offset in range(0,len(items),32):
        group=items[offset:offset+32];masked=[];mappings=[]
        for source in group:
            mapping={}
            def mask(match):
                token=str(999991+len(mapping))
                mapping[token]=match.group(0)
                return token
            masked.append(re.sub(r"\{\{[^{}]+\}\}",mask,english[source]));mappings.append(mapping)
        results=translate(masked,lang)
        for source,text,mapping in zip(group,results,mappings):
            if all(token in text for token in mapping):
                for token,placeholder in mapping.items():text=text.replace(token,placeholder)
            else:
                parts=re.split(r"(\{\{[^{}]+\}\})",english[source])
                nonempty=[part for part in parts if part and not part.startswith("{{")]
                translated=iter(translate(nonempty,lang))
                text="".join(part if not part or part.startswith("{{") else next(translated) for part in parts)
                fallback+=1
            required=sorted(re.findall(r"\{\{[^{}]+\}\}",english[source]))
            actual=sorted(re.findall(r"\{\{[^{}]+\}\}",text))
            if required!=actual:raise RuntimeError("placeholder mismatch "+lang)
            out[source]=text
        save(path,out)
        print(lang,min(offset+32,len(items)),"/",len(items),flush=True)
    for source in english:translations[source][lang]=out[source]
save(cache/"translations.json",translations)
print("translations ready",len(translations),"template fallbacks",fallback,flush=True)
