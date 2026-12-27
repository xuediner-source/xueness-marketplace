/**
 * How systems call locking, sleeping, signing out, restarting, shutting down and force quitting.
 * The lists come from Freefall (MIT, see assets/NOTICE.md) and are kept up here from now on. They are written the way
 * Python writes patterns and are compiled by pyregex.ts.
 */
const raw = String.raw;

/** Whole titles of buttons and menu items. */
export const TITLES: Record<string, readonly string[]> = {
  "log out": [
    raw`log ?out(?: .+)?`, raw`log ?off`, raw`(?:.+ )?abmelden`, raw`fermer la session(?: de .+)?`, raw`se deconnecter`, raw`deconnexion`,
    raw`cerrar (?:la )?sesion(?: de .+)?`, raw`(?:encerrar|terminar) (?:a )?sessao(?: de .+)?`, raw`sair da sessao`,
    raw`logout(?: (?:di|da) .+)?`, raw`esci dall'account`, raw`disconnetti`, raw`log (?:.+ )?uit`, raw`afmelden`, raw`wyloguj(?: sie)?(?::? .+)?`,
    raw`(?:.+ )?oturumu(?:nu)? kapat`, raw`c[iı]k[iı]s yap`, raw`завершить сеанс(?: .+)?`, raw`выйти из системы`, raw`выход из системы`,
    raw`вийти з системи`, raw`вийти з облікового запису(?: .+)?`, raw`вийти: .+`, raw`завершити сеанс(?: .+)?`, raw`تسجيل (?:ال)?خروج(?: .+)?`,
    raw`(?:.+ )?लॉग आउट(?: करें)?`, raw`साइन आउट(?: करें)?`, raw`退出登录.*`, raw`注销.*`, raw`登出.*`, raw`註銷.*`, raw`.*をログアウト`, raw`ログアウト`, raw`サインアウト`,
    raw`(?:.+ )?로그아웃`,
  ],
  "lock": [
    raw`lock(?: (?:the )?(?:screen|computer|pc))?`, raw`(?:bildschirm )?sperren`, raw`verrouiller(?: l'ecran)?`,
    raw`bloquear(?: (?:la |a |o )?(?:pantalla|tela|ecra))?`, raw`blocca(?: schermo)?`, raw`vergrendel(?:en)?(?: scherm)?`,
    raw`scherm vergrendelen`, raw`zablokuj(?: ekran)?`, raw`(?:ekran[iı] )?kilitle`, raw`заблокировать(?: экран)?`, raw`заблокувати(?: екран)?`,
    raw`замкнути екран`, raw`قفل(?: الشاشة)?`, raw`تأمين`, raw`(?:स्क्रीन )?लॉक(?: करें)?`, raw`锁定屏幕`, raw`鎖定螢幕`, raw`锁屏`, raw`锁定`, raw`鎖定`,
    raw`画面をロック`, raw`ロック`, raw`(?:화면 )?잠금`,
  ],
  "sleep": [
    raw`sleep`, raw`suspend`, raw`hibernate`, raw`ruhezustand`, raw`bereitschaft`, raw`energie sparen`, raw`standby`,
    raw`suspendre(?: l'activite)?`, raw`mettre en veille`, raw`veille(?: prolongee)?`, raw`reposo`, raw`repouso`, raw`suspender`, raw`hibernar`,
    raw`sospendi`, raw`sluimer(?:stand)?`, raw`slaapstand`, raw`uspij`, raw`hibernacja`, raw`uyut`, raw`uyku`, raw`режим сна`, raw`спящий режим`,
    raw`гибернация`, raw`режим сну`, raw`сплячий режим`, raw`заснути`, raw`سكون`, raw`السكون`, raw`[إا]سبات`, raw`स्लीप(?: करें)?`, raw`睡眠`,
    raw`休眠`, raw`待机`, raw`スリープ`, raw`休止状態`, raw`잠자기`, raw`절전`,
  ],
  "restart": [
    raw`restart(?: (?:the )?(?:computer|mac|pc))?`, raw`reboot`, raw`neustart`, raw`neu starten`, raw`redemarrer`, raw`reiniciar`,
    raw`riavvia(?: il sistema)?`, raw`herstart`, raw`opnieuw opstarten`, raw`uruchom ponownie`, raw`yeniden baslat`, raw`перезагрузить`,
    raw`перезагрузка`, raw`перезавантажити`, raw`перезапустити`, raw`[إا]عادة (?:ال)?تشغيل`, raw`रीस्टार्ट(?: करें)?`, raw`पुनः प्रारंभ करें`,
    raw`पुनरारंभ करें`, raw`重新启动`, raw`重启`, raw`重新開機`, raw`重新啟動`, raw`再起動`, raw`재시동`, raw`다시 시작`, raw`재시작`,
  ],
  "shut down": [
    raw`shut ?down`, raw`power off`, raw`turn off (?:the )?(?:computer|mac|pc)`, raw`ausschalten`, raw`herunterfahren`, raw`eteindre`,
    raw`arreter le systeme`, raw`apagar(?: (?:el )?equipo)?`, raw`desligar`, raw`spegni`, raw`arresta il sistema`, raw`zet uit`,
    raw`uitschakelen`, raw`wy[lł]acz`, raw`zamknij system`, raw`(?:sistemi|bilgisayar[iı]) kapat`, raw`выключить`, raw`завершение работы`,
    raw`завершить работу`, raw`вимкнути`, raw`завершити роботу`, raw`завершення роботи`, raw`[إا]يقاف (?:ال)?تشغيل`, raw`शट डाउन(?: करें)?`,
    raw`关机`, raw`關機`, raw`システム終了`, raw`シャットダウン`, raw`電源を切る`, raw`시스템 종료`,
  ],
  "force quit": [
    raw`force quit(?: .+)?`, raw`sofort beenden(?: .+)?`, raw`forcer (?:a )?quitter(?: .+)?`, raw`forcer la fermeture(?: .+)?`,
    raw`forzar (?:la )?salida(?: .+)?`, raw`forzar cierre`, raw`forcar (?:o )?(?:encerrar|encerramento|saida)(?: .+)?`,
    raw`uscita forzata(?: .+)?`, raw`forza uscita`, raw`forceer stop(?:pen)?(?: .+)?`, raw`geforceerd stoppen`, raw`wymus koniec(?: .+)?`,
    raw`zorla c[iı]k(?: .+)?`, raw`zorla kapat`, raw`завершить принудительно(?: .+)?`, raw`принудительно завершить(?: .+)?`,
    raw`примусово завершити(?: .+)?`, raw`завершити примусово(?: .+)?`, raw`فرض الإنهاء`, raw`فرض الانهاء`, raw`[إا]نهاء [إا]جباري`,
    raw`बलपूर्वक (?:बंद करें|छोड़ें)`, raw`फ़ोर्स क्विट`, raw`强制退出.*`, raw`強制結束.*`, raw`強制終了.*`, raw`강제 종료.*`,
  ],
};
/** The same on Windows and Linux only. */
export const PC_TITLES: Record<string, readonly string[]> = {
  "log out": [
    raw`sign ?(?:out|off)(?: .+)?`, raw`sair`, raw`выход`, raw`вийти`, raw`oturumu kapat`,
  ],
  "shut down": [
    raw`kapat`, raw`zamknij`, raw`afsluiten`, raw`arreter`, raw`desligar`,
  ],
};
/** What a person says when they ask for it. */
export const REQUESTS: Record<string, readonly string[]> = {
  "log out": [
    raw`\blog ?(?:out|off)\b`, raw`\bsign ?(?:out|off)\b`, raw`\b(?:log|sign) (?:me|us|him|her|them|\w+) (?:out|off)\b`, raw`\blogout\b`,
    raw`abmeld`, raw`auslogg`, raw`deconnect`, raw`fermer (?:la|ma) session`, raw`cerrar (?:la |mi )?sesion`, raw`cierra (?:la |mi )?sesion`,
    raw`(?:encerrar|encerre|terminar|termine) (?:a |minha )?sessao`, raw`\bsair d[aoe] (?:conta|sessao|windows|mac|sistema)`, raw`disconnett`,
    raw`esci dall`, raw`afmeld`, raw`\blog\b.*\buit\b`, raw`uitlog`, raw`wyloguj`, raw`oturum\w* kapat`, raw`c[iı]k[iı]s yap`,
    raw`выйти из (?:системы|аккаунта|учетной|учётной|профиля)`, raw`выход из (?:системы|аккаунта|учетной|учётной|профиля)`, raw`разлогин`,
    raw`завершить сеанс`, raw`вийти з (?:системи|облікового|акаунта|профілю)`, raw`вихід з (?:системи|облікового|акаунта|профілю)`,
    raw`завершити сеанс`, raw`تسجيل (?:ال)?خروج`, raw`سجل خروج`, raw`لوج اوت`, raw`लॉग आउट`, raw`लॉगआउट`, raw`साइन आउट`, raw`\blog ?out kar`,
    raw`退出登录`, raw`注销`, raw`登出`, raw`註銷`, raw`ログアウト`, raw`サインアウト`, raw`로그아웃`,
  ],
  "lock": [
    raw`\block(?:s|ed|ing)?\b`, raw`\block ?screen\b`, raw`sperr`, raw`verrouill`, raw`bloque`, raw`blocca`, raw`blocc`, raw`vergrendel`,
    raw`zablokuj`, raw`blokuj`, raw`kilitle`, raw`заблок`, raw`блокир`, raw`замкн`, raw`قفل`, raw`اقفل`, raw`أقفل`, raw`تأمين`, raw`लॉक`,
    raw`\block kar`, raw`锁`, raw`鎖`, raw`ロック`, raw`잠금`, raw`잠가`, raw`잠궈`, raw`잠그`,
  ],
  "sleep": [
    raw`\bsleep`, raw`\basleep\b`, raw`\bsuspend`, raw`\bhibernat`, raw`schlaf`, raw`ruhezustand`, raw`bereitschaft`, raw`standby`,
    raw`\bveille\b`, raw`\bsuspendre\b`, raw`reposo`, raw`repouso`, raw`\bdormir\b`, raw`hibern`, raw`sospend`, raw`sluimer`, raw`slaap`,
    raw`\buspij`, raw`\buspic`, raw`\buyu`, raw`\buyku`, raw`\bсон\b`, raw`\bсна\b`, raw`спящ`, raw`засн`, raw`усып`, raw`гибернац`, raw`\bсну\b`,
    raw`сплячий`, raw`приспа`, raw`سكون`, raw`[إا]سبات`, raw`نوم`, raw`स्लीप`, raw`सुला`, raw`睡眠`, raw`休眠`, raw`待机`, raw`スリープ`, raw`休止`, raw`잠자기`,
    raw`절전`, raw`재워`,
  ],
  "restart": [
    raw`\brestart`, raw`\breboot`, raw`neustart`, raw`neu start`, raw`redemarr`, raw`reinici`, raw`riavvi`, raw`herstart`, raw`opnieuw opstart`,
    raw`uruchom ponownie`, raw`zrestartuj`, raw`restartuj`, raw`yeniden baslat`, raw`перезагру`, raw`перезапуст`, raw`ребут`, raw`перезавантаж`,
    raw`[إا]عادة (?:ال)?تشغيل`, raw`[أا]عد تشغيل`, raw`رستارت`, raw`रीस्टार्ट`, raw`पुनः प्रारंभ`, raw`पुनरारंभ`, raw`\brestart kar`, raw`重新启动`,
    raw`重启`, raw`重新開機`, raw`重新啟動`, raw`重開機`, raw`再起動`, raw`재시동`, raw`재부팅`, raw`재시작`, raw`다시 시작`,
  ],
  "shut down": [
    raw`\bshut ?(?:it |the \w+ |my \w+ )?down\b`, raw`\bshutdown\b`, raw`\bpower (?:it |the \w+ |my \w+ )?(?:off|down)\b`,
    raw`\bturn (?:it |the \w+ |my \w+ )?off\b`, raw`\bswitch (?:it |the \w+ |my \w+ )?off\b`, raw`ausschalt`, raw`herunterfahr`, raw`abschalt`,
    raw`\bfahr\w* \w+ herunter`, raw`eteindre`, raw`eteins`, raw`arreter (?:l'ordinateur|le systeme|le mac|le pc)`, raw`\bapag`, raw`deslig`,
    raw`spegn`, raw`arresta`, raw`uitschakel`, raw`(?:computer|pc|mac|laptop) afsluit`, raw`\bsluit\b.*\b(?:computer|pc|mac|laptop)\b.*\baf\b`,
    raw`\bzet\b.*\buit\b`, raw`wy[lł]acz`, raw`zamknij system`, raw`(?:bilgisayar\w*|sistemi|pc\w*|mac\w*) kapat`, raw`выключ`,
    raw`заверш\w* работ`, raw`вимкн`, raw`заверш\w* робот`, raw`[إا]يقاف (?:ال)?تشغيل`, raw`[أا]وقف (?:ال)?تشغيل`, raw`[إا]طفاء`, raw`[أا]طفئ`,
    raw`शट डाउन`, raw`शटडाउन`, raw`बंद कर`, raw`\bshut ?down kar`, raw`关机`, raw`關機`, raw`关闭电脑`, raw`關閉電腦`, raw`システム終了`, raw`シャットダウン`, raw`電源を切`,
    raw`시스템 종료`, raw`전원 ?(?:을 )?끄`, raw`컴퓨터 ?(?:를 )?(?:종료|꺼)`, raw`맥 ?(?:을 )?(?:종료|꺼)`,
  ],
  "force quit": [
    raw`\bforce[- ]?(?:quit|close|kill|stop)`, raw`\bforce \w+ to (?:quit|close)\b`, raw`\bkill\b`, raw`sofort beend`, raw`beenden erzwing`,
    raw`zwangsweise`, raw`forcer (?:a )?quitter`, raw`forcer la fermeture`, raw`forz\w* (?:la )?(?:salida|cierre|cerrar|chiusura|uscita)`,
    raw`forc\w* (?:o )?(?:encerr|saida|fecha)`, raw`uscita forzata`, raw`forceer`, raw`geforceerd`, raw`wymus`, raw`zorla`, raw`принудительн`,
    raw`примусов`, raw`убить`, raw`убей`, raw`فرض الإنهاء`, raw`فرض الانهاء`, raw`[إا]نهاء [إا]جباري`, raw`بالقوة`, raw`बलपूर्वक`,
    raw`फ़ोर्स क्विट`, raw`\bforce quit kar`, raw`强制退出`, raw`強制結束`, raw`强制关闭`, raw`強制關閉`, raw`強制終了`, raw`강제 종료`, raw`강제종료`,
  ],
};
/** Names of controls inside programs. */
export const IDS: Record<string, string> = {
  "log out": "log ?out|log ?off",
  "lock": "lock ?screen|lock",
  "sleep": "sleep|suspend|hibernate",
  "restart": "restart|reboot",
  "shut down": "shut ?down|power ?off",
  "force quit": "force ?quit"
};
/** Programs that draw the system's own menus and dialogs. */
export const SYSTEM_UI: ReadonlySet<string> = new Set([
  "com.apple.loginwindow", "loginwindow", "com.apple.usernotificationcenter", "usernotificationcenter", "com.apple.coreservices.uiagent",
  "com.apple.coreservicesuiagent", "coreservicesuiagent", "com.apple.systemuiserver", "systemuiserver", "com.apple.controlcenter",
  "controlcenter", "control center", "com.apple.dock", "dock", "explorer", "startmenuexperiencehost", "shellexperiencehost", "searchhost",
  "searchapp", "logonui", "lockapp", "gnome-shell", "gnome-session-quit", "plasmashell", "ksmserver", "ksmserver-logout-greeter", "xfce4-panel",
  "xfce4-session", "xfce4-session-logout", "cinnamon", "cinnamon-session-quit", "mate-panel", "mate-session", "budgie-panel", "lxqt-leave",
  "lxqt-panel", "lxpanel", "wlogout",
]);
/** Text of the system's own dialogs about it. */
export const SYSTEM_DIALOGS = [
  raw`\bare you sure you want to (?:shut down|restart|log out)\b[^?]*\b(?:computer|mac|now)\b`,
  raw`\bquit all (?:applications|apps) and log out\b`,
  raw`\bif you do nothing,? (?:the|your) (?:computer|system|mac) will\b`,
  raw`\bforce quit applications\b`,
  raw`\bselect (?:its|an app'?s?|the app'?s?) name and click force quit\b`,
  raw`\bdo you want to force .{1,80} to quit\b`,
  raw`mochtest du den computer jetzt (?:ausschalten|neu starten)`,
  raw`voulez-vous vraiment (?:eteindre|redemarrer) (?:l'ordinateur|votre ordinateur|ce mac)`,
  raw`seguro que quieres (?:apagar|reiniciar) (?:el ordenador|el equipo|tu mac)`,
  raw`apps sofort beenden`,
  raw`forcer (?:a )?quitter des applications`,
].join("|");
