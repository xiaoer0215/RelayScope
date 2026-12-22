import type {Language} from "../src/public-paths.ts"
import type {MailPurpose} from "../src/sign-in-policy.ts"

type Template=Record<MailPurpose,string>&{note:string}
const english:Template={
  register:"Account registration code",login:"Sign-in code",reset:"Password reset code",bind:"Email confirmation code",
  note:"This code is valid for 10 minutes for this request only. Do not share it. If you did not request it, ignore this message."
}
const french:Template={
  register:"Code d’inscription",login:"Code de connexion",reset:"Code de réinitialisation du mot de passe",bind:"Code de confirmation de l’adresse e-mail",
  note:"Ce code est valable 10 minutes pour cette demande uniquement. Ne le communiquez à personne. Si vous n’avez rien demandé, ignorez ce message."
}
// Messages are generated on the server, including when it runs without the web asset bundle.
const templates:Record<Language,Template>={
  en:english,"en-CA":english,fr:french,"fr-CA":french,
  "zh-CN":{register:"注册账号验证码",login:"登录验证码",reset:"重置密码验证码",bind:"绑定邮箱验证码",
    note:"验证码在 10 分钟内有效，仅限本次操作。请勿转发。如非本人操作，请忽略此邮件。"},
  "zh-TW":{register:"註冊帳號驗證碼",login:"登入驗證碼",reset:"重設密碼驗證碼",bind:"綁定電子郵件驗證碼",
    note:"驗證碼於 10 分鐘內有效，僅限本次操作。請勿轉傳。若非本人操作，請忽略此郵件。"},
  de:{register:"Registrierungscode",login:"Anmeldecode",reset:"Code zum Zurücksetzen des Passworts",bind:"Code zur Bestätigung Ihrer E-Mail-Adresse",
    note:"Dieser Code ist nur für diese Anfrage und 10 Minuten lang gültig. Geben Sie ihn nicht weiter. Wenn Sie ihn nicht angefordert haben, ignorieren Sie diese Nachricht."},
  ja:{register:"アカウント登録用の確認コード",login:"ログイン用の確認コード",reset:"パスワード再設定用の確認コード",bind:"メールアドレス確認用のコード",
    note:"このコードは今回の操作に限り、10 分間有効です。他の人と共有しないでください。心当たりがない場合は、このメールを無視してください。"},
  ru:{register:"Код регистрации",login:"Код входа",reset:"Код сброса пароля",bind:"Код подтверждения адреса электронной почты",
    note:"Код действует 10 минут только для этого запроса. Никому его не сообщайте. Если вы не запрашивали код, проигнорируйте письмо."},
  vi:{register:"Mã đăng ký tài khoản",login:"Mã đăng nhập",reset:"Mã đặt lại mật khẩu",bind:"Mã xác nhận địa chỉ email",
    note:"Mã chỉ có hiệu lực trong 10 phút cho yêu cầu này. Không chia sẻ mã với người khác. Nếu bạn không yêu cầu mã, hãy bỏ qua email này."},
  hi:{register:"खाता पंजीकरण कोड",login:"साइन इन कोड",reset:"पासवर्ड रीसेट कोड",bind:"ईमेल पुष्टि कोड",
    note:"यह कोड केवल इस अनुरोध के लिए 10 मिनट तक मान्य है। इसे किसी के साथ साझा न करें। अगर आपने कोड नहीं माँगा है, तो इस ईमेल को अनदेखा करें।"},
  ar:{register:"رمز تسجيل الحساب",login:"رمز تسجيل الدخول",reset:"رمز إعادة تعيين كلمة المرور",bind:"رمز تأكيد البريد الإلكتروني",
    note:"هذا الرمز صالح لمدة 10 دقائق لهذا الطلب فقط. لا تشاركه مع أحد. إذا لم تطلب الرمز، فتجاهل هذه الرسالة."}
}
export function verificationEmail(site:string,purpose:MailPurpose,code:string,language:Language){
  const template=templates[language],title=template[purpose]
  return {subject:"["+site+"] "+title,text:site+" · "+title+"\n\n"+code+"\n\n"+template.note}
}
