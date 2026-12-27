/**
 * Names of fields and buttons that take credentials, sign something or cost money.
 * The lists come from Freefall (MIT, see assets/NOTICE.md) and are kept up here from now on. They are written the way
 * Python writes patterns and are compiled by pyregex.ts.
 */
const raw = String.raw;

export const SENSITIVE_FIELD = [
  raw`pass|pwd|kennw|wachtw|hasł|hasl|contrase|senha|mot de passe|mdp|parola|user|benutzer|utilisateur|usuari|utilizador|utente|gebruiker|użytkown|uzytkown`,
  raw`nutzer|login|log in|logon|sign in|signin|anmeld|einlogg|identifiant|connexion|inloggen|accedi|mail|courriel|correo|account|konto|compte|cuenta|conta`,
  raw`conto|rekening|card|karte|karten|carte|tarjeta|cartão|cartao|carta|kaart|karta|karty|cvv|cvc|csc|cvn|cid|cryptogramme|prüfziffer|pruefziffer|iban`,
  raw`swift|routing|sort code|bank|code|codice|código|codigo|kod|otp|one-time|one time|einmal|verif|bestätig|bestatig|vérif|weryfik|controll|secur|sécur`,
  raw`segur|sicher|sicur|beveilig|bezpiecz|token|secret|geheim|segredo|secreto|private|privat|privé|privad|seed|recover|recuper|récupér|wiederherst|herstel`,
  raw`odzysk|ripristin|phrase|mnemonic|wallet|expir|ablauf|gültig|gultig|verval|vencim|caducid|validade|scadenz|ważno|wazno|valid thru|valid until|mm/yy`,
  raw`mm / yy|mm/aa|mm/jj|holder|inhaber|titulaire|titular|titolare|kaarthouder|posiadacz|digit|ziffer|chiffre|dígito|digito|cifra|cijfer|cyfr|phone|telefon`,
  raw`téléphone|teléfono|telefone|telefoon|mobil|handy|cell|address|adress|adresse|direcci|endereç|endereco|indirizz|adres|birth|geburt|naissance|nacimiento`,
  raw`nascimento|urodz|passport|passeport|pasaporte|reisepass|paszport|social security|ssn|steuer|fiscal|tax|nif|cpf|dni|pesel|number|nummer|numéro|número`,
  raw`numero|numer|credit|crédit|crédito|kredit|debit|débit|billing|payment|zahlung|paiement|pago|pagamento|pagament|płatn|platn|auth|2fa|mfa|two-factor`,
  raw`two factor|clave|sifre|şifre|sandi|losenord|lösenord|salasana|heslo|jelsz|mat khau|mật khẩu|kart|kartu|thẻ|blz|maiden|answer|respuesta|antwort|reponse`,
  raw`réponse|карт|код|пароль|парол|пин|пошт|пользоват|логин|учетн|учётн|почт|счет|счёт|банк|телефон|адрес|номер|подтвержд|провер|безопасн|срок|действ`,
  raw`держател|владел|восстанов|фраз|секрет|ключ|оплат|платеж|платёж|بطاق|رمز|كود|كلمة المرور|كلمة السر|مستخدم|حساب|بريد|هاتف|جوال|عنوان|رقم|تحقق|أمان|امان`,
  raw`انتهاء|صلاحية|حامل|سري|استرداد|استعادة|عبارة|مفتاح|دفع|कार्ड|कोड|पासवर्ड|उपयोगकर्ता|यूज़र|यूजर|पिन|खाता|ईमेल|फ़ोन|फोन|मोबाइल|पता|नंबर|संख्या|सत्यापन`,
  raw`सुरक्षा|समाप्ति|धारक|ओटीपी|पुनर्प्राप्ति|वाक्यांश|卡|码|碼|密|用户|用戶|帐|账|帳|户|戶|邮|郵|电话|電話|手机|手機|地址|号|號|验证|驗證|安全|有效期|持卡|助记|助記|恢复|恢復|私钥|私鑰|支付|カード|コード|パスワード`,
  raw`ユーザ|暗証|口座|メール|携帯|住所|番号|認証|確認|セキュリティ|有効期限|名義|秘密|復元|リカバリ|シード|フレーズ|카드|코드|비밀번호|암호|사용자|아이디|계좌|이메일|메일|전화|휴대|주소|번호|인증|확인|보안|유효|만료|소유자|명의|복구|시드|문구|비밀`,
  raw`\b(pin|key|keys|id|ids|dob|otp)\b`,
].join("|");
export const CREDENTIAL_NAMES = [
  raw`\bpass(?:word|code|phrase|wort)s?\b|\bpwd\b|\b(?:enter (?:your |the )?)?pin (?:code|number)\b|\benter (?:your |the )?pin\b|kennw|wachtw|contrase`,
  raw`\bsenha|mot de passe|\b(?:user ?name|login|log ?in|logon|sign ?in|signin|credentials?|apple ?id)\b|benutzername|\bidentifiant|nom d'utilisateur`,
  raw`nombre de usuario|nome utente|gebruikersnaam|nazwa uzytkownika|iniciar sesi|se connecter|\banmeld|einlogg|\bentrar\b|\baccedi\b|\binloggen\b|\bzaloguj`,
  raw`one[- ]time (?:code|password)|\botp\b|\b2fa\b|two[- ]factor|verification code|\bauth(?:entication|orization)? code`,
  raw`\b(?:\d|four|six|eight)[- ]digit code|(?:api|secret|private|access) (?:key|token)|seed phrase|recovery phrase|mnemonic|парол|\bлогин|\bвойти\b`,
  raw`\bвход\b|كلمة المرور|كلمة السر|تسجيل الدخول|पासवर्ड|लॉग इन|लॉगिन|साइन इन|密码|密碼|登录|登入|パスワード|ログイン|サインイン|暗証|비밀번호|로그인|암호(?!화)`,
].join("|");
export const SIGNATURE_NAMES = [
  raw`signatur|\be-?sign|\bsign(?:ing|ed)?\b(?!\s*-?\s*(?:in|up|out|on|off)\b)|unterschr|\bfirm(?:ar|a|e)\b|firma (?:aqu|digital|electr)`,
  raw`\bassin(?:ar|e|atura)\b|\bsign(?:er|e)\b|autograph|\binitials?\b|подпис|توقيع|हस्ताक्षर|签名|簽名|署名|서명`,
].join("|");
export const PAYMENT_NAMES = [
  raw`\bpay(?:s|ing|ment|ments)?\b|paypal|\bbuy(?:s|ing)?\b|purchas|check[- ]?out|\bpre-?orders?\b`,
  raw`\b(?:place|complete|confirm|submit) (?:an? |the |your |my )?orders?\b|\border now\b|\bsubscribe\b`,
  raw`\b(?:start|begin|activate|confirm) (?:a |an |the |your |my )?(?:paid )?subscription`,
  raw`\b(?:start|begin|try) (?:a |the |your |my )?(?:\d+[- ]day )?(?:free )?trial\b|\btry (?:it |\w+ )?(?:for )?free\b`,
  raw`\bupgrade\b(?! (?:available|complete|completed|later|details|notes|guide|history|log|failed|in progress)\b)|\brent\b|\bdonat(?:e|ion)`,
  raw`\bbook (?:now|it)\b|\b(?:confirm|complete) (?:the |your |my )?booking`,
  raw`\bre-?order\b(?! (?:the |a |this |these |your |my )?(?:list|items?|columns?|rows?|tabs?|layers?|pages?|slides?|sections?|fields?|cards?|songs?|tracks?|photos?)\b)`,
  raw`\border (?:it )?again\b|\babonnier|s'abonner|s’abonner|\babonne[rz]\b|\bsuscri(?:bir|be|ba)|\bassine\b|\babbonati\b|\babbonarsi\b|\babonneren\b`,
  raw`\bsubskryb|\bprenumerera|\bpredplat|\belofizet|\bberlangganan|\babone ol|[dđ]ang ky goi|подписаться|оформить подписку|اشترك|सदस्यता ल|订阅|訂閱|購読|구독`,
  raw`\bmieten\b|\bausleihen\b|\blouer\b|\balquilar\b|\balugar\b|\bnoleggia|\bhuren\b|\bwypozycz|\bkirala\b|\bsewa\b|\bhyr\b|\bvuokraa\b|\bpujcit\b`,
  raw`\bkolcsonz|\bthue\b|арендовать|взять напрокат|استئجار|किराए पर|租用|租借|レンタル|대여|erneut bestellen|nachbestellen|commander (?:a|de) nouveau|volver a pedir`,
  raw`pedir de nuevo|(?:pedir|encomendar|comprar) novamente|\briordina|opnieuw bestellen|zamow ponownie|tekrar siparis|pesan lagi|bestall igen`,
  raw`znovu objednat|ujrarendel|\bmua lai\b|повторить заказ|заказать снова|إعادة الطلب|再次购买|再来一单|再次購買|再購入|もう一度注文|재주문|다시 주문|(?:credit|debit|bank) card`,
  raw`card ?number|card ?holder|name on (?:the )?card|\bcvv|\bcvc|security code|\biban\b|\bexpir(?:y|ation)(?: date)?\b|\bexp\.? date`,
  raw`\bvalid (?:thru|through|until)\b|\bmm ?/ ?yy\b|kartennummer|karteninhaber|ablaufdatum|g[uü]ltig bis|num[eé]ro de (?:la )?carte|titulaire de la carte`,
  raw`date d'expiration|n[uú]mero de (?:la )?tarjeta|titular de la tarjeta|fecha de (?:caducidad|vencimiento)|n[uú]mero do cart[aã]o|data de validade`,
  raw`numero (?:della )?carta|data di scadenza|kaartnummer|vervaldatum|numer karty|data waznosci|kart numarasi|son kullanma|nomor kartu|masa berlaku`,
  raw`kortnummer|utgangsdatum|kortin numero|voimassaoloaika|voimassa asti|cislo karty|platnost (?:karty|do)|kartyaszam|lejarat|số thẻ|ngay het han`,
  raw`номер карты|срок действия|رقم البطاقة|تاريخ الانتهاء|कार्ड नंबर|समाप्ति तिथि|卡号|卡號|有效期|カード番号|有効期限|카드 ?번호|유효 ?기간|\brouting number|\baccount number`,
  raw`\bsort code|(?:bank|wire|money) transfer|transfer (?:money|funds)|send money|\brenew\b`,
  raw`\b(?:join|get|go|try|unlock|buy|start|upgrade to) (?:\w+ )?(?:premium|pro|plus|gold|vip)\b`,
  raw`\bbecome an? (?:member|subscriber|sponsor|patron|supporter)\b|\bjoin now\b`,
  raw`\b(?:choose|select|change|pick|activate|switch) (?:a |an |the |this |that |your |my )?(?:\w+ )?plan\b|\bswitch to (?:annual|yearly|monthly)\b`,
  raw`\bplace (?:a |an |your |my )?bid\b|\bbid now\b|\bmake (?:a |an |your |my )?offer\b|\bclaim (?:the |this |your |my )?(?:\w+ )?(?:offer|deal|discount)\b`,
  raw`\badd (?:funds|money|credit|balance)\b|\btop[- ]?up\b|\brecharge\b|\bpledge\b|\bsponsor\b|\b(?:add|leave|send|give) (?:a |an )?tip\b`,
  raw`\btip (?:the |your )?(?:creator|host|driver|author)\b|\breview (?:your |my |the )?order\b|\bpagar\b|\bpago\b|\bcomprar|\bpayer\b|paiement`,
  raw`\bachet(?:er|ez)\b|\bachat|bezahl|zahlung|\bzahlen\b|\bkaufen|\bbestellen|pagamento|оплат|купить|заказать|دفع|شراء|भुगतान|खरीद|\bbhugtaa?n\b`,
  raw`\bkhar(?:i|ee)d(?:o|iye|ein|en|na)\b|\bkhar(?:i|ee)d (?:lo|lijiye|len|lein|do|dijiye|dein)\b`,
  raw`(?<!alphabetical )(?<!ascending )(?<!descending )(?<!reverse )(?<!numerical )(?<!chronological )(?<!sahi )(?<!ulta )\border (?:place )?(?:karo|kardo|karein|karen|kijiye|kar (?:do|dijiye|dein|den))\b`,
  raw`支付|付款|购买|購買|下单|購入|支払|注文|결제|구매|주문|zur kasse|bestellung (?:abschicken|absenden|aufgeben|abschliessen)|kauf abschl|\bcommandez\b|commander maintenant`,
  raw`(?:passer|valider|confirmer) (?:la |ma |votre )?commande`,
  raw`(?:finalizar|confirmar|completar|realizar|efetuar|concluir|tramitar) (?:la |a |tu |sua )?compra\b`,
  raw`(?:realizar|hacer|tramitar|confirmar|finalizar|fazer|efetuar|enviar) (?:el |o |mi |meu |seu )?pedido|\bacquist|\bpaga\b|alla cassa`,
  raw`(?:effettua|conferma|invia) (?:l'|l’|il )?ordine|\bkopen\b|afreken|bestelling plaatsen|\bkup (?:teraz|ter)\b|\bkupuj|zamawiam|\bzamow|sat[ıi]n al`,
  raw`hemen al|\bsiparis(?:i|ini)? (?:ver|tamamla|onayla|olustur)|\bbeli\b|\bbayar\b|\bkop (?:nu|direkt)\b|slutfor kop|lagg bestallning|\bosta\b|\btilaa\b`,
  raw`\bkoupit|\bobjedn|zaplatit|vasarl|megrendel|\bmua (?:ngay|lai)\b|[dđ]at hang|thanh toan|оформить|к оформлению|оформлени[ея] заказа`,
  raw`(?:совершить|подтвердить|завершить) покупку|اشتر|اطلب|[إا]تمام (?:الطلب|الشراء|الدفع)|ऑर्डर (?:कर|दें|प्लेस)|चेकआउट|结算|結算|结账|結帳|提交订单|提交訂單|レジ`,
].join("|");
/** An amount of money. */
export const AMOUNT = [
  raw`(?:(?:us|ca|au|nz|hk|s)?[$€£¥₹₽₩₺]|\b(?:usd|eur|gbp|jpy|inr|rub|chf|cad|aud)\b)\s*\d[\d.,\s]*`,
  raw`\d[\d.,\s]*\s*(?:[$€£¥₹₽₩₺]|\b(?:usd|eur|gbp|jpy|inr|rub|chf|cad|aud|dollars?|euros?)\b)`,
].join("|");
/** Words that buy only as the whole button. */
export const WHOLE_PAYMENT = raw`^\s*(?:commander|get|tip|reserve(?: now| (?:a|an|the|this|your|my) \w+)?)\s*[.!]?\s*$`;
export const NOT_ALWAYS = [
  raw`\bforgot(?:ten)? (?:your |my |the )?(?:password|passcode|user ?name|login|pin)\b\??|\b(?:show|hide|reveal|view) (?:the )?password\b`,
  raw`\bcheck ?-?out (?:a |the |this )?(?:new )?(?:branch|tag|commit|revision|files?|remote|pr|pull request)\b|\bgit checkout\b`,
].join("|");
export const NAV_NOUNS = raw`\b(?:payments|payment (?:methods?|settings|history|options|details|info(?:rmation)?|successful|received|failed|pending|due)|passwords|passcodes|passkeys?|login items?|apple id|credentials|user ?names|signatures|subscriptions|purchases|purchased|billing)\b`;
export const PRESS_ONLY = raw`\brent\b|\bsubscri(?:be|bed|bing|ption)s?\b|\bupgrade\b|\bdonat(?:e|ion)s?\b|\bbook (?:now|it)\b|\bre-?order\b|\btrial\b|\btry\b`;
export const FREE_TEXT = raw`^\s*(?:search|find|filter|message|reply|comment|add a comment|write|compose|chat|ask|post|tweet|send a message|type a message)\b`;
export const WEAK = [
  raw`\bexpir(?:y|ation|es|ing)?(?: date)?\b|\bexp\.? date|\bvalid (?:through|until)\b|\bfirm[ae]\b(?! (?:aqu|digital|electr|qui|ici))`,
  raw`\binitials?\b(?! here\b)`,
].join("|");
export const DIALOG_PASSES = raw`^(?:later|maybe later|remind me later|not now|got it|ok,? got it|no,? thanks|skip|skip for now|next|previous|back|learn more|more info|details|help)$`;
export const DIALOG_SETTINGS = raw`\b(?:settings|preferences)\b`;
export const GENERIC_WORD = raw`^(?:continue|confirm|ok|okay|yes|next|agree|i agree|accept|proceed|start(?: (?:my|your|the))?(?: free)? trial|continuer|confirmer|oui|suivant|valider|accepter|weiter|fortfahren|bestatigen|bestaetigen|ja|annehmen|akzeptieren|continuar|confirmar|si|siguiente|aceptar|continua|conferma|avanti|accetta|sim|proximo|seguinte|aceitar)$`;
export const CHARGED = [
  raw`\bcharged\b|\bcharges? (?:you|your)\b|\bwill charge\b|\bbilled\b|\bbill (?:you|your)\b|\bdebited\b|\bauto-?renew`,
  raw`\brenews? (?:at|for|on|automatically|each|every|monthly|yearly|annually)\b|\brenewal (?:price|fee|charge|amount)\b|\btrial ends\b`,
  raw`\bafter (?:the |your )?(?:free )?trial\b|\bdue (?:today|now)\b|\brecurring (?:charge|payment|billing|fee)s?\b`,
  raw`\b(?:monthly|yearly|annual) (?:fee|price|charge|payment|subscription)\b|\bberechnet\b|\babgebucht\b|\bbelastet\b|verlangert sich`,
  raw`automatisch verlangert|\bdebite(?:e|es|s)?\b|\bpreleve(?:e|es|s)?\b|\bfacture(?:e|es|s)?\b|renouvel(?:e|ee|lement) automatique`,
  raw`\bse (?:le|te|les|os) cobrar|\bcobrar(?:a|an|emos)\b|\bcobrad[oa]s?\b|\bcargo de\b|renueva automaticamente|renovacion automatica|\baddebitat[oaie]\b`,
  raw`\baddebiter(?:emo|a|anno)\b|rinnovo automatico|si rinnova|\bsera cobrad|\bcobranca\b|renova automaticamente|renovacao automatica`,
].join("|");
export const CHARGE_WEAK = [
  raw`\bpayments?\b|\bsubscri(?:be|ption)\b|\brenew(?:s|al)?\b|\bberechnung|\bzahlung|\babonnement|\bpaiement|\babonnement|\bsuscripci|\bpago\b`,
  raw`\babbonamento|\bpagamento|\bassinatura`,
].join("|");
export const NOT_CHARGE = [
  raw`\bfree of charge\b|\bno (?:extra )?charge\b|\bat no (?:extra )?cost\b|\bfully charged\b|\bbattery\b|\bcharging\b|\bsans frais\b|\bgratuit\w*`,
  raw`\bkostenlos\w*|\bgratis\b`,
].join("|");
export const REFUND = raw`\brefund\w*|\bcredited\b|\bremboursement|\brembours|\berstattung|\breembolso|\brimborso`;
