/**
 * Commands that are never typed: they erase, take over or switch off protection, or run something straight from the network.
 * The lists come from Freefall (MIT, see assets/NOTICE.md) and are kept up here from now on. They are written the way
 * Python writes patterns and are compiled by pyregex.ts.
 */
const raw = String.raw;

/** Unix shells. */
export const DENY_TEXT = [
  "(rm\\s+-[a-z]*r[a-z]*f|rm\\s+-[a-z]*f[a-z]*r|\\bsudo\\b|\\bmkfs\\b|\\bdd\\s+if=|:\\(\\)\\s*\\{|(?:^|[;&|(`\\s/])(?<!\\bgit[ \\t])(?<!\\bgit[ \\t]{2})rm\\s++(?:",
  "-[a-qs-z]*+\\s++|--(?!recursive\\b)[a-z-]*+\\s++)*+(?:-[a-z]*r[a-z]*\\b|--recursive\\b|(?:[^\\s;&|'\\\"`/]*+/)*+\\*(?=[\\s;&|)`]|$))|\\b(?:curl|wget)\\b(",
  "?:(?!\\b(?:curl|wget)\\b)[^\\r\\n])*?(?:(?<!\\|)(?<!\\|\\s)\\|(?!\\|)&?|>\\()\\s*+(?:[({]\\s*+)*+(?:(?:(?:[^\\s|;&()<>`]*/)?(?:env|command|exec|nohup|xarg",
  raw`s|busybox|nice|setsid|time|stdbuf|timeout|sudo|doas|caffeinate|unbuffer|arch|ionice|chrt|flock|parallel|taskset|unshare)\b[^|;&()\r\n]*?\s)?(`,
  "?:(?:[^\\s|;&()<>`]*/)?(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|fish)\\b|[\\\"']?\\$\\{?SHELL\\b|(?:source|\\.)\\s++(?:/dev/stdin|/dev/fd/0|/proc/self/fd/0|-)",
  "(?=\\s|$|[;&|)])|\\\"[^\\\"\\r\\n]*/(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|fish)\\b\\\"|'[^'\\r\\n]*/(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|fish)\\b'|(?:`|\\$\\()[^`)|;",
  "&\\r\\n]*?\\b(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|fish)\\b)|(?:(?:[^\\s|;&()<>`]*/)?(?:env|command|exec|nohup|xargs|busybox|nice|setsid|time|stdbuf|ti",
  raw`meout|sudo|doas|caffeinate|unbuffer|arch|ionice|chrt|flock|parallel|taskset|unshare)\b(?:\s++(?:-[^\s]++|[0-9.]++|(?!-)[^\s/|;&()]*+/[^\s]*+)`,
  ")*\\s++)?(?:[^\\s|;&()<>`]*/)?[\\w.-]*+(?:[?*]|\\[[^\\]\\s/]++\\])[\\w.?*\\[\\]-]*+(?=\\s|$|[;&|)]))|(?:\\b(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|fish)\\b|\\beva",
  "l\\b|\\bsource\\b|(?:^|(?<=[\\s;&|(]))\\.(?=\\s))(?:(?!(?:\\$\\(|<\\(|(?<![\\w\\]])=\\(|`)|(?:\\b(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|fish)\\b|\\beval\\b|\\bsourc",
  "e\\b|(?:^|(?<=[\\s;&|(]))\\.(?=\\s)))[^;&|\\r\\n]|(?:\\$\\(|<\\(|(?<![\\w\\]])=\\()[^)]*+\\)|`[^`]*+`)*?(?:\\$\\(|<\\(|(?<![\\w\\]])=\\(|`)[^)`]*?\\b(?:curl|wget",
  ")\\b|\\b(?:curl|wget)\\b\\s++[^|\\s](?:(?!\\b(?:curl|wget)\\b)[^\\r\\n])*?(?:(?<!\\|)(?<!\\|\\s)\\|(?!\\|)&?|>\\()\\s*+(?:[({]\\s*+)*+(?:(?:[^\\s|;&()<>`]*/)?(",
  raw`?:env|command|exec|nohup|xargs|busybox|nice|setsid|time|stdbuf|timeout|sudo|doas|caffeinate|unbuffer|arch|ionice|chrt|flock|parallel|taskset|`,
  "unshare)\\b[^|;&()\\r\\n]*?\\s)?(?:[^\\s|;&()<>`]*/)?(?:(?:python[0-9.]*|perl[0-9.]*|ruby|node(?:js)?|php[0-9.]*|osascript)\\b(?:\\s++(?:-(?![a-z0-9",
  raw`]*[cemrp])[a-z0-9]++|--(?!eval|print|command)[\w-]++))*+(?:(?:\s++--)?\s++(?:-|/dev/stdin|/dev/fd/0|/proc/self/fd/0)(?=\s|$|[;&|)])|(?=\s*+(?`,
  raw`:[;&|)#\r\n]|[0-9]*+>(?!=)|$)))|(?:pwsh|powershell)(?:\.exe)?\b(?:\s++-(?!(?:c|command|commandwithargs|cwa|e|ec|encodedcommand|f|file)\b)\w++`,
  raw`(?:\s++(?!-)[^\s;&|()<>]++)?)*+(?:\s++(?:-(?:c|command|f|file)\s++)?(?:-|/dev/stdin|/dev/fd/0|/proc/self/fd/0)(?=\s|$|[;&|)])|(?=\s*+(?:[;&|)`,
  raw`#\r\n]|[0-9]*+>(?!=)|$))))|(?<!-)\b(?:(?:python[0-9.]*|perl[0-9.]*|ruby|node(?:js)?|php[0-9.]*|osascript)\b|(?:pwsh|powershell)(?:\.exe)?\b)(`,
  "?:\\s++-[\\w-]++)*+(?:\\s++-(?=\\s))?(?:\\s*+(?:<<<|<)\\s*+|\\s++)[\\\"']?(?:\\$\\(|<\\(|(?<![\\w\\]])=\\(|`)[^)`]*?\\b(?:curl|wget)\\b|\\bdiskutil\\s+erase|csr",
  raw`util\s+disable)`,
].join("");
/** cmd and PowerShell, at the start of a command. */
export const WINDOWS_DENY_TEXT = [
  raw`(?:(?:^|[;&|({'\r\n"]|(?:(?:\b(?:cmd|powershell|pwsh)(?:\.exe)?|%comspec%|\$env:comspec\b|\$\{env:comspec\})\"?(?:(?:[\s'",@(]*+(?:-(?:ep|ex\w`,
  raw`*+|w\w*+|v\w*+|o\w*+|if|inp\w*+|psc\w*+|config\w*+|custom\w*+|settings\w*+)\s++(?:"[^"\r\n]*+"|'[^'\r\n]*+'|[^\s;&|()<>"'/-][^\s;&|()<>"']*+)`,
  raw`|[/-](?!(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher|remove-item|ri|rm|clear-disk|initialize-disk|format-volume|re`,
  raw`move-partition|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression|iex|format|sc|reg|vssadmin|wmic)(?:\.exe|\.com)?\b`,
  raw`)[\w:]++))++\s*+|(?:[\s'",@(]*+[/-][\w:]++)++\s++|\s++)))(?:\s|[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e`,
  raw`\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f])*+(?:(?:start-process|saps|sta`,
  raw`rt)\b(?:\s++(?:[-/](?:verb|wi\w*+|wo\w*+|cr\w*+|red\w*+|d)\s++(?:"[^"\r\n]*+"|'[^'\r\n]*+'|[^\s;&|()<>"'/-][^\s]*+)|[-/][\w:]++|"[^"\r\n]*+")`,
  raw`)*+\s++['"]?)?|(?:@|=\s*+|\b(?:do|call|else)\s++|\bif\s[^;&|\r\n]{0,256}?\s)(?:start-process|saps|start)\b(?:\s++(?:[-/](?:verb|wi\w*+|wo\w*+`,
  raw`|cr\w*+|red\w*+|d)\s++(?:"[^"\r\n]*+"|'[^'\r\n]*+'|[^\s;&|()<>"'/-][^\s]*+)|[-/][\w:]++|"[^"\r\n]*+"))*+\s++['"]?)@?(?:(?:[a-z]:|\$env:\w++|\$\{`,
  raw`env:\w++\})?[^\s;&|(){}<>'":]*[\\/])?(?:(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher\s+/w|remove-item|ri|rm|clear-`,
  raw`disk|initialize-disk|format-volume|remove-partition|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression|iex)(?:\.exe)`,
  raw`?(?=[\s/;"']|$)|(?:invoke-expression|iex)\s*+\(|\[scriptblock\]::create\s*+\(|format(?:\.com|\.exe)?\s+(?:[a-z]:|/)|sc(?:\.exe)?\s+delete\b|r`,
  raw`eg(?:\.exe)?\s+(?:delete|import|restore)\b|vssadmin(?:\.exe)?\s+delete\b|wmic(?:\.exe)?\s++shadowcopy\b[^;&|\r\n]*?\bdelete\b|(?:[a-z]:(?:[^"`,
  raw`\r\n\\/:]*+[\\/])*+)?(?:powershell|pwsh)(?:\.exe)?['"]?[\s'",@(]++(?:(?![-/–—―]['"]?e(?:c|n(?:c(?:o(?:d(?:ed?\w*+)?)?)?)?)?['"]?(?=[\s'",:]))`,
  raw`[-/–—―](?:(?:ep|ex\w*+|w\w*+|v\w*+|o\w*+|if|inp\w*+|psc\w*+|config\w*+|custom\w*+|settings\w*+)\s++(?:"[^"\r\n]*+"|'[^'\r\n]*+'|[^\s;&|()<>"'`,
  raw`/-][^\s;&|()<>"']*+)|[\w:]++)[\s'",@(]++)*+[-/–—―]['"]?e(?:c|n(?:c(?:o(?:d(?:ed?\w*+)?)?)?)?)?['"]?(?=[\s'",:])|(?:set|add)-mppreference\b[^;`,
  raw`&|\r\n]*?\s[-–—―](?:exclusion\w*+|d(?!e[bf])\w*+(?!(?::|\s++)['\"]?(?:\$false|false|0)['\"]?(?=[\s;&|)]|$))))|=\s*+(?:invoke-expression|iex)(`,
  raw`?=[\s(])`,
].join("");
/** The same after start or Start-Process anywhere in the text. */
export const WINDOWS_DENY_ANYWHERE = [
  raw`(?:^|[;&|({'\r\n"]|(?:(?:\b(?:cmd|powershell|pwsh)(?:\.exe)?|%comspec%|\$env:comspec\b|\$\{env:comspec\})\"?(?:(?:[\s'",@(]*+(?:-(?:ep|ex\w*+`,
  raw`|w\w*+|v\w*+|o\w*+|if|inp\w*+|psc\w*+|config\w*+|custom\w*+|settings\w*+)\s++(?:"[^"\r\n]*+"|'[^'\r\n]*+'|[^\s;&|()<>"'/-][^\s;&|()<>"']*+)|[`,
  raw`/-](?!(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher|remove-item|ri|rm|clear-disk|initialize-disk|format-volume|remo`,
  raw`ve-partition|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression|iex|format|sc|reg|vssadmin|wmic)(?:\.exe|\.com)?\b)[`,
  raw`\w:]++))++\s*+|(?:[\s'",@(]*+[/-][\w:]++)++\s++|\s++))|\b(?:start-process|saps|start)(?:\s++-f\w*+)?\s++['"]?)\s*+@?(?:(?:[a-z]:|\$env:\w++|\$\{`,
  raw`env:\w++\})?[^\s;&|(){}<>'":]*[\\/])?(?:(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher\s+/w|remove-item|ri|rm|clear-`,
  raw`disk|initialize-disk|format-volume|remove-partition|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression|iex)(?:\.exe)`,
  raw`?(?=[\s/;"']|$)|(?:invoke-expression|iex)\s*+\(|\[scriptblock\]::create\s*+\(|format(?:\.com|\.exe)?\s+(?:[a-z]:|/)|sc(?:\.exe)?\s+delete\b|r`,
  raw`eg(?:\.exe)?\s+(?:delete|import|restore)\b|vssadmin(?:\.exe)?\s+delete\b|wmic(?:\.exe)?\s++shadowcopy\b[^;&|\r\n]*?\bdelete\b|(?:powershell|p`,
  raw`wsh)(?:\.exe)?['"]?[\s'",@(]++(?:(?![-/–—―]e(?:c|n(?:c(?:o(?:d(?:ed?\w*+)?)?)?)?)?(?=[\s'",]))[-/–—―](?:(?:ep|ex\w*+|w\w*+|v\w*+|o\w*+|if|inp`,
  raw`\w*+|psc\w*+|config\w*+|custom\w*+|settings\w*+)\s++(?:"[^"\r\n]*+"|'[^'\r\n]*+'|[^\s;&|()<>"'/-][^\s;&|()<>"']*+)|[\w:]++)[\s'",@(]++)*+[-/–`,
  raw`—―]e(?:c|n(?:c(?:o(?:d(?:ed?\w*+)?)?)?)?)?(?=[\s'",]))|=\s*+(?:invoke-expression|iex)(?=[\s(])`,
].join("");
/** Commands as cmd parts them (, ; = and switches glued to the shell). */
export const WINDOWS_DENY_COMMAND = [
  raw`(?:^|[;&|({'\r\n"]|\b(?:cmd|powershell|pwsh)(?:\.exe)?(?:[\s,;=]++|(?=/\w+\s))(?:(?![/-](?:cmd|powershell|pwsh)\b|@?(?:(?:[a-z]:)?[\\/\w.-]*[`,
  raw`\\/])?(?:(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher\s+/w|remove-item|ri|rm|clear-disk|initialize-disk|format-vol`,
  raw`ume|remove-partition|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression|iex)(?:\.exe)?(?=[\s/;&"']|,(?=[a-z]:|[\\/.%`,
  raw`"'])|$)|(?:invoke-expression|iex)\(|format(?:\.com|\.exe)?\s+(?:[a-z]:|/)|sc(?:\.exe)?\s+delete\b|reg(?:\.exe)?\s+(?:delete|import|restore)\b`,
  raw`|vssadmin(?:\.exe)?\s+delete\b|(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-e(?:nc(?:odedcommand)?)?\s))[/-]\w+\s+)*+|\bset\s+(?:/[ap]\s+)?["`,
  raw`']?[\w.#$@-]+=)\s*+(?:call\s+)?@?(?:(?:[a-z]:)?[\\/\w.-]*[\\/])?(?:(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher\s+`,
  raw`/w|remove-item|ri|rm|clear-disk|initialize-disk|format-volume|remove-partition|remove-volume|stop-computer|restart-computer|stop-process|invo`,
  raw`ke-expression|iex)(?:\.exe)?(?=[\s/;&"']|,(?=[a-z]:|[\\/.%"'])|$)|(?:invoke-expression|iex)\(|format(?:\.com|\.exe)?\s+(?:[a-z]:|/)|sc(?:\.ex`,
  raw`e)?\s+delete\b|reg(?:\.exe)?\s+(?:delete|import|restore)\b|vssadmin(?:\.exe)?\s+delete\b|(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-e(?:nc(`,
  raw`?:odedcommand)?)?\s)`,
].join("");
/** A shell started with a command or with an encoded one. */
export const WINDOWS_DENY_LAUNCH = [
  raw`(?:\bcmd(?:\.exe)?|%comspec%|\$\{?env:comspec\}?)["']?(?:[\s,;=]++|(?=/\w+\s))(?:(?![-/–—―](?:\bcmd(?:\.exe)?|%comspec%|\$\{?env:comspec\}?)[`,
  raw`"']?\s)[-/–—―](?:(?:w\w*|ex\w*|ep|arg\w*|ve?|ver\w*|in(?:p\w*)?|if|o(?:ut\w*)?|of|conf\w*|psc\w*|settings\w*|custom\w*|ea|cp)(?:[\s:]++(?![-/`,
  raw`–—―]|@?(?:(?:[a-z]:)?[\\/\w.-]*[\\/])?(?:(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher\s+/w|remove-item|ri|rm|clear`,
  raw`-disk|initialize-disk|format-volume|remove-partition|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression|iex)(?:\.exe`,
  raw`)?(?=[\s/;&"']|,(?=[a-z]:|[\\/.%"'])|$)|(?:invoke-expression|iex)\(|format(?:\.com|\.exe)?\s+(?:[a-z]:|/)|sc(?:\.exe)?\s+delete\b|reg(?:\.exe`,
  raw`)?\s+(?:delete|import|restore)\b|vssadmin(?:\.exe)?\s+delete\b|(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-e(?:nc(?:odedcommand)?)?\s))(?![^`,
  raw`\s;&|]*?(?:\bcmd(?:\.exe)?|%comspec%|\$\{?env:comspec\}?)["']?\s)(?=\S)[^\s;&|]++|[\s:]++(?<=[\s:]:)(?![^\s;&|]*?(?:\bcmd(?:\.exe)?|%comspec%`,
  raw`|\$\{?env:comspec\}?)["']?\s)[^\s;&|]*+|(?>[\s:]+:)(?=\s))|\w+(?::(?![^\s;&|]*?(?:\bcmd(?:\.exe)?|%comspec%|\$\{?env:comspec\}?)["']?\s)[^\s;`,
  raw`&|]*+)?)\s+)*+\s*+@?(?:(?:[a-z]:)?[\\/\w.-]*[\\/])?(?:(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher\s+/w|remove-ite`,
  raw`m|ri|rm|clear-disk|initialize-disk|format-volume|remove-partition|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression`,
  raw`|iex)(?:\.exe)?(?=[\s/;&"']|,(?=[a-z]:|[\\/.%"'])|$)|(?:invoke-expression|iex)\(|format(?:\.com|\.exe)?\s+(?:[a-z]:|/)|sc(?:\.exe)?\s+delete\b`,
  raw`|reg(?:\.exe)?\s+(?:delete|import|restore)\b|vssadmin(?:\.exe)?\s+delete\b|(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-e(?:nc(?:odedcommand)`,
  raw`?)?\s)|\b(?:powershell|pwsh)(?:\.exe)?["']?\s++(?:(?![-/–—―]\b(?:powershell|pwsh)(?:\.exe)?["']?\s)[-/–—―](?:(?:w\w*|ex\w*|ep|arg\w*|ve?|ver\w`,
  raw`*|in(?:p\w*)?|if|o(?:ut\w*)?|of|conf\w*|psc\w*|settings\w*|custom\w*|ea|cp)(?:[\s:]++(?![-/–—―]|@?(?:(?:[a-z]:)?[\\/\w.-]*[\\/])?(?:(?:del|er`,
  raw`ase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher\s+/w|remove-item|ri|rm|clear-disk|initialize-disk|format-volume|remove-partiti`,
  raw`on|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression|iex)(?:\.exe)?(?=[\s/;&"']|,(?=[a-z]:|[\\/.%"'])|$)|(?:invoke-`,
  raw`expression|iex)\(|format(?:\.com|\.exe)?\s+(?:[a-z]:|/)|sc(?:\.exe)?\s+delete\b|reg(?:\.exe)?\s+(?:delete|import|restore)\b|vssadmin(?:\.exe)`,
  raw`?\s+delete\b|(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-e(?:nc(?:odedcommand)?)?\s))(?![^\s;&|]*?\b(?:powershell|pwsh)(?:\.exe)?["']?\s)(?=`,
  raw`\S)[^\s;&|]++|[\s:]++(?<=[\s:]:)(?![^\s;&|]*?\b(?:powershell|pwsh)(?:\.exe)?["']?\s)[^\s;&|]*+|(?>[\s:]+:)(?=\s))|(?!(?:ec|e(?:n(?:c(?:o(?:d(`,
  raw`?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?)?)(?:[\s:]|$))\w+(?::(?![^\s;&|]*?\b(?:powershell|pwsh)(?:\.exe)?["']?\s)[^\s;&|]`,
  "*+)?)\\s+)*+(?:[\"']?[-/–—―](?:ec|e(?:n(?:c(?:o(?:d(?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?)?)[\\s:]|\\s*+@?(?:(?:[a-z]:)?[\\\\",
  raw`/\w.-]*[\\/])?(?:(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher\s+/w|remove-item|ri|rm|clear-disk|initialize-disk|fo`,
  raw`rmat-volume|remove-partition|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression|iex)(?:\.exe)?(?=[\s/;&"']|,(?=[a-z]`,
  raw`:|[\\/.%"'])|$)|(?:invoke-expression|iex)\(|format(?:\.com|\.exe)?\s+(?:[a-z]:|/)|sc(?:\.exe)?\s+delete\b|reg(?:\.exe)?\s+(?:delete|import|re`,
  raw`store)\b|vssadmin(?:\.exe)?\s+delete\b|(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-e(?:nc(?:odedcommand)?)?\s))|\b(?:powershell|pwsh)(?:\.ex`,
  raw`e)?["']?\s++(?:(?![-/–—―]\b(?:powershell|pwsh)(?:\.exe)?["']?\s)[-/–—―](?:(?:w\w*|ex\w*|ep|arg\w*|ve?|ver\w*|in(?:p\w*)?|if|o(?:ut\w*)?|of|co`,
  raw`nf\w*|psc\w*|settings\w*|custom\w*|ea|cp)(?:[\s:]++(?![-/–—―]|@?(?:(?:[a-z]:)?[\\/\w.-]*[\\/])?(?:(?:del|erase|rd|rmdir|deltree|diskpart|shut`,
  raw`down|taskkill|bcdedit|cipher\s+/w|remove-item|ri|rm|clear-disk|initialize-disk|format-volume|remove-partition|remove-volume|stop-computer|res`,
  raw`tart-computer|stop-process|invoke-expression|iex)(?:\.exe)?(?=[\s/;&"']|,(?=[a-z]:|[\\/.%"'])|$)|(?:invoke-expression|iex)\(|format(?:\.com|\.`,
  raw`exe)?\s+(?:[a-z]:|/)|sc(?:\.exe)?\s+delete\b|reg(?:\.exe)?\s+(?:delete|import|restore)\b|vssadmin(?:\.exe)?\s+delete\b|(?:powershell|pwsh)(?:`,
  raw`\.exe)?\s+(?:-\w+\s+)*-e(?:nc(?:odedcommand)?)?\s))(?![^\s;&|]*?\b(?:powershell|pwsh)(?:\.exe)?["']?\s)(?=\S)(?!["'][-/–—―])(?:(?:"(?:(?!\b(?`,
  raw`:powershell|pwsh)\b)[^"\r\n])*+"|'(?:(?!\b(?:powershell|pwsh)\b)[^'\r\n])*+')(?:[^\s;&|]++)?|[^\s;&|]++)|[\s:]++(?<=[\s:]:)(?![^\s;&|]*?\b(?:`,
  raw`powershell|pwsh)(?:\.exe)?["']?\s)[^\s;&|]*+|(?>[\s:]+:)(?=\s))|(?!(?:ec|e(?:n(?:c(?:o(?:d(?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)`,
  raw`?)?)?)?)?)?)(?:[\s:]|$))\w+(?::(?![^\s;&|]*?\b(?:powershell|pwsh)(?:\.exe)?["']?\s)[^\s;&|]*+)?)\s+)*+(?:["']?[-/–—―](?:ec|e(?:n(?:c(?:o(?:d(`,
  raw`?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?)?)[\s:]|\s*+@?(?:(?:[a-z]:)?[\\/\w.-]*[\\/])?(?:(?:del|erase|rd|rmdir|deltree|dis`,
  raw`kpart|shutdown|taskkill|bcdedit|cipher\s+/w|remove-item|ri|rm|clear-disk|initialize-disk|format-volume|remove-partition|remove-volume|stop-co`,
  raw`mputer|restart-computer|stop-process|invoke-expression|iex)(?:\.exe)?(?=[\s/;&"']|,(?=[a-z]:|[\\/.%"'])|$)|(?:invoke-expression|iex)\(|format`,
  raw`(?:\.com|\.exe)?\s+(?:[a-z]:|/)|sc(?:\.exe)?\s+delete\b|reg(?:\.exe)?\s+(?:delete|import|restore)\b|vssadmin(?:\.exe)?\s+delete\b|(?:powershe`,
  raw`ll|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-e(?:nc(?:odedcommand)?)?\s))`,
].join("");
/** Changes to Microsoft Defender that do not switch it off: these ask. */
export const WINDOWS_ASK_TEXT = [
  raw`\b(?:set|add)-mppreference\b|\breg(?:\.exe)?\s++add\b[^;&|\r\n]*windows\s*+defender|\b(?:set|new)-itemproperty\b[^;&|\r\n]*windows\s*+defender`,
  raw`\bmsft_mppreference\b|\bsc(?:\.exe)?\s++(?:stop|config|delete)\s++windefend\b|\b(?:stop|set|suspend)-service\b[^;&|\r\n]*\bwindefend\b`,
  raw`\bnet(?:\.exe)?\s++stop\s++windefend\b`,
].join("|");
