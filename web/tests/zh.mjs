// Import first in a test that checks the Chinese texts of a page module: with nothing stored, the page's boot
// (js/ui/lang.js) follows the system language, which in Node is the machine's.
import "../js/ui/lang.js";
import { setLang } from "../js/core/i18n.js";

setLang("zh");
