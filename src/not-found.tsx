import {ArrowRight,Compass,FileQuestion} from "lucide-react"
import {tr} from "./i18n"
import {Link} from "./state"

export function NotFound(){
  return <section className="wrap page not-found" aria-labelledby="not-found-title">
    <div className="not-found-card">
      <div className="not-found-mark" aria-hidden="true">
        <span>404</span>
        <FileQuestion/>
      </div>
      <div className="not-found-copy">
        <p className="not-found-kicker"><Compass size={15}/>{tr("页面不存在")}</p>
        <h1 id="not-found-title">{tr("没有找到这个页面")}</h1>
        <p>{tr("链接可能已经失效，可以从首页重新查找。")}</p>
        <div className="not-found-actions">
          <Link to="" className="primary-link">{tr("回到首页")}</Link>
          <Link to="providers" className="read-link">{tr("浏览服务商")}<ArrowRight size={16}/></Link>
        </div>
      </div>
    </div>
  </section>
}
