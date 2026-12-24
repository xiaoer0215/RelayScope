import {language} from "../i18n"

// Wallet and order amounts are stored in fen. Provider model prices use their own currency.
const yuan=new Intl.NumberFormat(language,{style:"currency",currency:"CNY"})
export const formatBalance=(fen:number)=>yuan.format(fen/100)
