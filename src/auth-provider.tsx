import {useId} from "react"
import {faGithub,faTelegram} from "@fortawesome/free-brands-svg-icons"
import type {IdentityProvider} from "./sign-in-policy"

declare const MODEL_ICONS:Record<string,string>

/*!
 * LINUX DO logo adapted from https://github.com/linux-do/cdk/blob/9e2bdc6548311ab902f341b3932eac93bde12deb/frontend/components/icons/logo.tsx
 * MIT License
 * Copyright (c) 2025 linux.do
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
function LinuxDoIcon(){
  const id=useId()
  return <svg className="auth-brand" viewBox="0 0 120 120" fill="none" aria-hidden="true">
    <clipPath id={id}><circle cx="60" cy="60" r="47"/></clipPath>
    <circle fill="#f0f0f0" cx="60" cy="60" r="50"/>
    <g clipPath={"url(#"+id+")"}>
      <rect fill="#1c1c1e" x="10" y="10" width="100" height="30"/>
      <rect fill="#f0f0f0" x="10" y="40" width="100" height="40"/>
      <rect fill="#ffb003" x="10" y="80" width="100" height="30"/>
    </g>
  </svg>
}

export function AuthProviderIcon({provider}:{provider:IdentityProvider}){
  if(provider==="linuxdo")return <LinuxDoIcon/>
  if(provider==="google")return <img className="auth-brand" alt="" src={MODEL_ICONS.google}/>
  const [width,height,,,path]=(provider==="github"?faGithub:faTelegram).icon
  return <svg className="auth-brand" viewBox={"0 0 "+width+" "+height} fill={provider==="github"?"#1f2328":"#229ed9"} aria-hidden="true">
    {(Array.isArray(path)?path:[path]).map((d,index)=><path key={index} d={d}/>)}
  </svg>
}
