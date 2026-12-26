// QueueHawk email copy. Runs in your own Google account (script.google.com) and sends from your Gmail.
// It only ever sends messages it collects itself from the QueueHawk server, so there is no key to keep safe.
var SERVER = "https://queuehawk-api.chetan-vs9202.workers.dev/mail/";

function doPost(e) {
  var id = "";
  try { id = String(JSON.parse(e.postData.contents).id || ""); } catch (err) { /* not for us */ }
  if (/^[a-f0-9]{48}$/.test(id) && MailApp.getRemainingDailyQuota() > 25) {
    var r = UrlFetchApp.fetch(SERVER + id, {muteHttpExceptions: true});
    if (r.getResponseCode() === 200) {
      var m = JSON.parse(r.getContentText());
      MailApp.sendEmail({to: m.to, subject: m.subject, body: m.text, name: "QueueHawk", noReply: true});
    }
  }
  return ContentService.createTextOutput("ok");
}

// Run this once by hand to give permission, and to see that email works.
function test() { UrlFetchApp.fetch(SERVER, {muteHttpExceptions: true}); MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "QueueHawk email works", "You're ready."); }
