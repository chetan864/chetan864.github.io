import {$, call, localPrices, installer} from "./lib.js?b=200";
installer($("installBtn"), $("installNote"));
// The prices are already on the page. This swaps in the visitor's own currency.
try { const pl = await call("GET", "/plans"), p = await localPrices(pl); $("pm").textContent = p.month; $("py").textContent = p.year; if (!pl.on) $("soon").hidden = false; } catch { /* the page's own prices stay */ }
