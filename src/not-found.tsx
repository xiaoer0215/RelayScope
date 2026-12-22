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
        <p className="not-found-kicker"><Compass size={15}/>{tr("The page does not exist.")}</p>
        <h1 id="not-found-title">{tr("Not found this page.")}</h1>
        <p>{tr("The link may have been invalid and can be searched again from the homepage.")}</p>
        <div className="not-found-actions">
          <Link to="" className="primary-link">{tr("Return to the main page.")}</Link>
          <Link to="providers" className="read-link">{tr("Visit the service provider")}<ArrowRight size={16}/></Link>
        </div>
      </div>
    </div>
  </section>
}
