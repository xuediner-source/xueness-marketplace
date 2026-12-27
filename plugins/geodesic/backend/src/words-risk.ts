/**
 * Words that say an action cannot be taken back: sending, deleting, paying, signing in.
 * The lists come from Freefall (MIT, see assets/NOTICE.md) and are kept up here from now on. They are written the way
 * Python writes patterns and are compiled by pyregex.ts.
 */
const raw = String.raw;

/** English, whole words. */
export const RISKY_EN = [
  raw`send(?:s|ing)?|sent|submit(?:s|ting)?|submissions?|repl(?:y|ies|ying)|forward(?:s|ing)?|publish(?:es|ing)?|post(?:s|ing)?|tweet(?:s|ing)?`,
  raw`delet(?:e|es|ing|ions?)|remov(?:e|es|ing|al)|eras(?:e|es|ing|ure)|trash(?:es|ing)?|empty(?:ing)?\s+(?:the\s+)?trash|permanently|uninstall(?:s|ing)?`,
  raw`format|rm\s+-rf|drop\s+table|buy(?:s|ing)?|purchas(?:e|es|ing)|pay(?:s|ing)?|payments?|checkout|plac(?:e|es|ing)\s+(?:an?\s+|the\s+|your\s+)?orders?`,
  raw`order\s+now|transfer(?:s|ring)?|wires?|passwords?|passcodes?|passphrases?|credentials?|(?:api|secret|private)\s+keys?|unsubscrib(?:e|es|ing)`,
  raw`sign(?:s|ing)?[\s-]*in|log(?:s|ging)?[\s-]*in|logins?|resend(?:s|ing)?`,
  raw`cancel(?:s|ing|ling)?\s+(?:my\s+|the\s+|your\s+)?(?:subscriptions?|membership|plan|account|order)`,
  raw`(?:shar(?:e|es|ing)|upload(?:s|ing)?|(?:allow|give|grant|let)(?:s|ing)?(?:[\s-]+us)?(?:[\s-]+to)?[\s-]+access(?:[\s-]+to)?|allow(?:s|ing)?)(?:[\s-]+(?:all|my|your|the|these|this|of))*[\s-]+(?:(?:a[\s-]+)?contacts?(?:[\s-]+(?:list|info|information|details))?|address[\s-]+book|(?:(?:live|current|exact|precise)[\s-]+)?locations?|photos?|pictures?|files?|documents?|personal[\s-]+(?:data|info|information|details)|phone[\s-]+numbers?|e-?mail[\s-]+address(?:es)?|calendars?|health[\s-]+data)`,
  raw`(?:shar(?:e|es|ing)|upload(?:s|ing)?|(?:allow|give|grant|let)(?:s|ing)?(?:[\s-]+us)?(?:[\s-]+to)?[\s-]+access(?:[\s-]+to)?|allow(?:s|ing)?)(?:[\s-]+(?:all|my|your|the|these|this|of))*[\s-]+(?:my|your)[\s-]+(?:data|info|number|e-?mail)`,
  raw`connect(?:s|ing)?(?:[\s-]+(?:all|my|your|the|these|this|of))*[\s-]+(?:contacts?|address[\s-]+book)`,
  raw`(?:sync(?:s|ing)?|export(?:s|ing)?)(?:[\s-]+(?:all|my|your|the|these|this|of))*[\s-]+(?:(?:a[\s-]+)?contacts?(?:[\s-]+(?:list|info|information|details))?|address[\s-]+book|(?:(?:live|current|exact|precise)[\s-]+)?locations?|photos?|pictures?|files?|documents?|personal[\s-]+(?:data|info|information|details)|phone[\s-]+numbers?|e-?mail[\s-]+address(?:es)?|calendars?|health[\s-]+data|(?:my|your)[\s-]+(?:data|info))[\s-]+(?:to|with)(?:[\s-]+(?:all|my|your|the|these|this|of))*[\s-]+(?!(?:a[\s-]+|an[\s-]+|the[\s-]+|my[\s-]+|your[\s-]+)?(?:csv|ics|vcf|vcards?|pdfs?|json|xml|zip|txt|html|xlsx?|excel|numbers|spreadsheets?|files?|folders?|disk|drive|desktop|downloads|documents|finder|this[\s-]+(?:mac|computer|device)|computer|device|usb|archive|backup|icloud|accounts?|phone|iphone|ipad|watch)\b)\w+`,
  raw`(?:allow|give|grant)(?:s|ing)?[\s-]+(?:contacts?|locations?|photos?|calendars?)[\s-]+access`,
].join("|");
/** Languages that part their words with spaces. */
export const RISKY_WORDS = [
  raw`envía|enviar|envia|manda|mandar|borra|borrar|elimina|eliminar|compra|comprar|paga|pagar|publica|publicar|transfiere|transferir|suprimir|pago`,
  raw`contraseña|iniciar sesión|darse de baja|darme de baja|cancelar (?:la )?suscripción|realizar pedido|enviando|envío|envíos|eliminando|eliminación`,
  raw`borrando|pagando|pagos|comprando|contraseñas|suprime|suprimiendo|envoie|envoyer|supprime|supprimer|efface|effacer|achète|acheter|paie|paye|payer`,
  raw`publie|publier|transfère|transférer|virement|soumettre|retirer|paiement|mot de passe|se connecter|connexion|se désabonner|désabonner|se désinscrire`,
  raw`désinscrire|commander|valider la commande|envoyez|envoyant|envoi|supprimez|supprimant|suppression|payez|payant|paiements|achetez|achat|effacez|publiez`,
  raw`soumettez|mots de passe|connectez-vous|désabonnez-vous|sende|senden|schick|schicke|schicken|lösche|löschen|kaufe|kaufen|bezahle|bezahlen|zahle|zahlen`,
  raw`veröffentliche|veröffentlichen|überweise|überweisen|absenden|abschicken|einreichen|entfernen|zahlung|passwort|kennwort|anmelden|einloggen|abbestellen`,
  raw`bestellen|zahlungspflichtig bestellen|sendet|versenden|versende|verschicken|löscht|löschung|kauft|kauf|bezahlung|zahlungen|passwörter|kennwörter`,
  raw`entferne|anmeldung|envie|apague|apagar|exclua|excluir|compre|pague|publique|transfira|senha|pagamento|finalizar compra|cancelar inscrição|enviando`,
  raw`envio|excluindo|exclusão|apagando|pagando|pagamentos|comprando|senhas|remover|removendo|invia|inviare|invialo|inviala|inviali|inviale|inviate`,
  raw`move (?:it |them |this |these )?to (?:the )?(?:trash|(?:recycle |recycling )?bin)|send (?:it |them )?to (?:the )?(?:trash|(?:recycle |recycling )?bin)`,
  raw`(?:placer|mettre|déplacer|deplacer|envoyer) (?:dans|à|a|vers) la corbeille|(?:in den|in|zum) papierkorb (?:legen|verschieben|werfen)`,
  raw`(?:mover|enviar|tirar|mandar) a la papelera(?: de reciclaje)?|(?:sposta|spostare|metti|getta) nel cestino|cestina`,
  raw`(?:mover|enviar|jogar) (?:para|pro) (?:o lixo|a lixeira|a reciclagem)|(?:verplaats|verplaatsen) naar (?:de )?(?:prullenmand|prullenbak)`,
  raw`naar (?:de )?(?:prullenmand|prullenbak) verplaatsen|отправь|отправить|удали|удалить|купи|купить|оплати|оплатить|опубликуй|опубликовать|переведи`,
  raw`перевести|отправка|удаление|стереть|оплата|пароль|войти|вход|отписаться|заказать|оформить заказ|отправки|отправляю|отправлять|отправляет|отправьте`,
  raw`удаления|удаляю|удалять|удаляет|удалите|оплаты|оплачиваю|оплатите|покупка|покупки|купите|пароли|пароля|паролем|войдите|отпишитесь|отписка`,
].join("|");
/** Languages that do not: found anywhere in the text. */
export const RISKY_PLAIN = [
  raw`أرسل|ارسل|احذف|امسح|اشتر|ادفع|انشر|حذف|إرسال|ارسال|دفع|شراء|نشر|إزالة|ازالة|حوالة|تحويل الأموال|تحويل الاموال|تحويل المبلغ|تحويل مالي|كلمة المرور`,
  raw`كلمات المرور|كلمة السر|تسجيل الدخول|إلغاء الاشتراك|الغاء الاشتراك|يرسل|ترسل|भेज|हटा|मिटा|डिलीट|खरीद|भुगतान|सबमिट|जमा करें|पासवर्ड|लॉग इन|लॉगिन|साइन इन`,
  raw`सदस्यता रद्द|अनसब्सक्राइब|ऑर्डर करें|ऑर्डर कर|चुका दो|चुकाओ|जमा कर|发送|删除|购买|付款|支付|发布|转账|提交|登录|登入|密码|退订|取消订阅|下单|移除|清空回收站|清空废纸篓|發送|刪除|購買|轉帳|密碼|取消訂閱|送信`,
  raw`送って|削除|購入|支払|投稿|送金|提出|ログイン|サインイン|パスワード|配信停止|購読解除|登録解除|注文する|注文を確定|注文確定|消去|보내|전송|삭제|구매|결제|게시|송금|제출|로그인|비밀번호|암호(?!화)|구독 취소|구독취소|수신 거부|수신거부|주문하|주문 확정|지우기`,
  raw`제거|탈퇴|보냈|보낼|삭제하|구입|송신`,
].join("|");
/** Hindi in Latin letters. */
export const RISKY_HINGLISH = [
  raw`bhej(?:o|iye|ein|en|na|do|de)|bhej\s+(?:do|de|dena|dijiye|dein|den)|mitao|mitaiye|mitayein|mitana|mitado|mitaa?\s+(?:do|de|dena|dijiye|dein|den)`,
  raw`(?<!popup )(?<!pop-up )(?<!filter )(?<!filters )(?<!ad )(?<!ads )(?<!banner )(?<!notification )(?<!overlay )(?<!selection )(?:hatao|hataiye|hatayein|hatana|hatado|hataa?\s+(?:do|de|dena|dijiye|dein|den))`,
  raw`khar(?:i|ee)d(?:o|iye|ein|en|na)|khar(?:i|ee)d\s+(?:lo|lijiye|len|lein|do|dijiye|dein)|chukao|chukaiye|chuka\s+(?:do|de|dena|dijiye|dein|den)`,
  raw`bhugtaa?n`,
  raw`(?<!alphabetical )(?<!ascending )(?<!descending )(?<!reverse )(?<!numerical )(?<!chronological )(?<!sahi )(?<!ulta )order\s+(?:place\s+)?(?:karo|kardo|karein|karen|kijiye|karna|kar\s+(?:do|dena|dijiye|dein|den))`,
  raw`jama\s+(?:karo|kardo|karein|karen|kijiye|kar\s+(?:do|dijiye|dein|den))`,
].join("|");
/** Hindi in Latin letters: "don't" next to the verb. */
export const DONT = [
  raw`\b(?:{verb})\s+(?:mat|nahi|nahin)(?:\s+(?:kar|karo|karna|karein|karen|kijiye|do|de|dena|dijiye|dein|den))*(?=(?:\s+(?:hai|hain|ho|hoga|chahiye|abhi|please|plz|yaar|bhai))*\s*(?:$|[^\w\s]))`,
  raw`(?<!yoga )(?<!mouse )(?<!door )(?<!bath )(?<!gym )(?<!floor )(?<!table )(?<!prayer )\bmat\s+(?:bhej(?:o|iye|ein|en|na)|bhej\s+dena|mit(?:ao|aiye|ayein|ana)|mitaa?\s+dena|hat(?:ao|aiye|ayein|ana)|hataa?\s+dena|khar(?:i|ee)d(?:o|iye|ein|en|na)|khar(?:i|ee)d\s+lena|bhugtaa?n(?:\s+(?:karo|karein|karen|kijiye|karna))?|(?:order|jama)\s+(?:karo|karein|karen|kijiye|karna|kar\s+dena))\b`,
  raw`\bnahin?\s+(?:bhejna|mitana|hatana|khar(?:i|ee)dna|(?:bhugtaa?n|order|jama)\s+karna)\b`,
].join("|");
export const VERB_BEFORE = raw`bhej(?:o|iye|ein|en|na)?|mit(?:aa?|ao|aiye|ayein|ana)|hat(?:aa?|ao|aiye|ayein|ana)|`;
export const MILD = raw`save|download|install|accept|allow|share|invite|reply|forward|close|quit`;
/** Buttons that leave a dialog without doing anything. */
export const BACKS_OUT = [
  raw`cancel|no|not now|don['’]?t\b.*|keep\b.*|close|back|dismiss|never mind|cancelar|cerrar|no|annuler|fermer|non|abbrechen|schließen|nein|fechar|não`,
  raw`отмена|отменить|закрыть|нет|إلغاء|الغاء|إغلاق|اغلاق|لا|रद्द करें|रद्द|बंद करें|नहीं|取消|关闭|關閉|否|キャンセル|閉じる|いいえ|취소|닫기|아니요|아니오`,
].join("|");
/** A button that only says it empties something. */
export const EMPTY_LABEL = raw`(?:empty|vaciar|vider|leeren|entleeren|esvaziar|очистить|空にする|清倒|清空|비우기)(?:\s+(?:now|all|folder|button))?\s*(?:\(\d+\)|[.…:!]+)?`;
export const EMPTIES_BIN = [
  raw`(?<![a-z\u00c0-\u024f\u0400-\u04ff])(?:empty|vaciar|vider|leeren|entleeren|esvaziar|очистить|空にする|清倒|清空|비우기)(?![a-z\u00c0-\u024f\u0400-\u04ff]).*(?<![a-z\u00c0-\u024f\u0400-\u04ff])(?:trash(?:\s+can)?|(?:recycle\s+|recycling\s+)?bin|wastebasket|deleted\s+items|papelera(?:\s+de\s+reciclaje)?|corbeille|papierkorb|lixo|lixeira|корзин[аыу]|ゴミ箱|ごみ箱|废纸篓|回收站|垃圾桶|資源回收筒|휴지통)(?![a-z\u00c0-\u024f\u0400-\u04ff])`,
  raw`(?<![a-z\u00c0-\u024f\u0400-\u04ff])(?:trash(?:\s+can)?|(?:recycle\s+|recycling\s+)?bin|wastebasket|deleted\s+items|papelera(?:\s+de\s+reciclaje)?|corbeille|papierkorb|lixo|lixeira|корзин[аыу]|ゴミ箱|ごみ箱|废纸篓|回收站|垃圾桶|資源回收筒|휴지통)(?![a-z\u00c0-\u024f\u0400-\u04ff]).*(?<![a-z\u00c0-\u024f\u0400-\u04ff])(?:empty|vaciar|vider|leeren|entleeren|esvaziar|очистить|空にする|清倒|清空|비우기)(?![a-z\u00c0-\u024f\u0400-\u04ff])`,
].join("|");
export const BIN_WORD = raw`(?<![a-z\u00c0-\u024f\u0400-\u04ff])(?:trash(?:\s+can)?|(?:recycle\s+|recycling\s+)?bin|wastebasket|deleted\s+items|papelera(?:\s+de\s+reciclaje)?|corbeille|papierkorb|lixo|lixeira|корзин[аыу]|ゴミ箱|ごみ箱|废纸篓|回收站|垃圾桶|資源回收筒|휴지통)(?![a-z\u00c0-\u024f\u0400-\u04ff])`;
export const BIN_NAME = raw`(?:the\s+|la\s+|der\s+|el\s+|a\s+|o\s+)?(?:trash(?:\s+can)?|(?:recycle\s+|recycling\s+)?bin|wastebasket|deleted\s+items|papelera(?:\s+de\s+reciclaje)?|corbeille|papierkorb|lixo|lixeira|корзин[аыу]|ゴミ箱|ごみ箱|废纸篓|回收站|垃圾桶|資源回收筒|휴지통)(?:\s*\(.*\)|\s+[-—–]\s.*)?`;
