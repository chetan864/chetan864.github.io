// Fills in the grievance officer's contact from config.json, as text only.
const el = document.getElementById("gOfficer");
fetch("config.json", {cache: "no-store"}).then(r => r.json()).then(c => {
  const name = String(c.grievanceName || "").trim(), email = String(c.grievanceEmail || "").trim();
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
  el.replaceChildren(document.createTextNode(`${name}, `));
  const a = document.createElement("a");
  a.href = "mailto:" + encodeURIComponent(email).replace("%40", "@") + "?subject=ListHawk%20grievance";
  a.textContent = email;
  el.append(a);
}).catch(() => {});
