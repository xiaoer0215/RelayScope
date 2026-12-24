import assert from "node:assert/strict"
import {installClient} from "../src/install-session.ts"

// Exercise the same client as the setup page. Node's fetch has no browser cookie
// jar, so retain the signed setup cookies across requests, including across ports.
export function setupBrowser(backend,{origin=backend,forwarded={},cookies=new Map(),block=false}={}){
  const calls=[]
  const client=installClient(origin,async (input,options)=>{
    const target=new URL(input)
    assert.equal(target.origin,origin)
    assert.equal(options.credentials,"same-origin")
    assert.equal(options.cache,"no-store")
    assert.equal(options.redirect,"error")
    const cookie=[...cookies].map(([name,value])=>name+"="+value).join("; ")
    const headers={...forwarded,...options.headers,...(cookie?{cookie}:{}),...(options.method==="POST"?{origin}:{})}
    const response=await fetch(backend+target.pathname,{...options,headers})
    calls.push([target.pathname.split("/").at(-1),response.status])
    assert.match(response.headers.get("cache-control")??"",/no-store/)
    const set=response.headers.getSetCookie()
    if(response.ok&&options.method==="GET"&&!cookie)assert.equal(set.length,1)
    for(const raw of set){
      const pair=raw.split(";")[0],name=pair.split("=")[0]
      assert.match(name,/^rs_install_/)
      assert.match(raw,/; Path=\/api\/v1\/install(?:;|$)/)
      assert.match(raw,/; HttpOnly/)
      assert.match(raw,/; SameSite=Strict/)
      if(block||target.protocol!=="https:"&&/; Secure/.test(raw))continue
      const value=pair.slice(name.length+1)
      if(value)cookies.set(name,value)
      else cookies.delete(name)
    }
    return response
  })
  return {client,cookies,calls}
}
