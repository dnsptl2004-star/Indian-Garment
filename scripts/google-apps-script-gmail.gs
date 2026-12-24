// Deploy in Google Apps Script (script.google.com) under dnsptl2004@gmail.com
// Deploy -> New deployment -> Web app -> Execute as: Me -> Who has access: Anyone
// Then paste the Web App URL into Render env: GMAIL_WEBHOOK_URL=https://script.google.com/macros/s/.../exec

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    var expectedSecret = PropertiesService.getScriptProperties().getProperty("WEBHOOK_SECRET") || "";
    if (expectedSecret && data.secret !== expectedSecret) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Unauthorized" }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    if (!data.to || !data.subject) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Missing to/subject" }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    var opts = { name: "Indian Garment" };
    if (data.html) opts.htmlBody = data.html;
    if (data.replyTo) opts.replyTo = data.replyTo;
    GmailApp.sendEmail(data.to, data.subject, data.text || "", opts);
    return ContentService.createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
