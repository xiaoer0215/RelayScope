import {Check,Globe2} from "lucide-react"
import {useTranslation} from "react-i18next"
import {language,languageHref,rememberLanguage} from "./i18n"
import {languages,type Language} from "./public-paths"
import {Popover,PopoverContent,PopoverTrigger} from "./ui/popover"

export function LanguageMenu(){
  const {t}=useTranslation()
  const label=t("Language")
  return <Popover>
    <PopoverTrigger className="language-button" aria-label={label} title={label+" · "+languages[language]}><Globe2 size={18}/></PopoverTrigger>
    <PopoverContent className="language-menu" aria-label={label} align="end" sideOffset={8} collisionPadding={12}>
      <div className="language-heading"><Globe2 size={15}/>{label}</div>
      <div className="language-options" dir="ltr">
        {(Object.keys(languages) as Language[]).map(code=>
          <a key={code} lang={code} hrefLang={code} href={languageHref(code)} aria-current={code===language?"true":undefined}
            onClick={()=>rememberLanguage(code)}>
            <bdi>{languages[code]}</bdi>{code===language&&<Check size={15}/>}
          </a>)}
      </div>
    </PopoverContent>
  </Popover>
}
