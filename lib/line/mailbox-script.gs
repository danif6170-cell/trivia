// חיבור תיבת האימייל לקו הטלפוני. הסקריפט רץ בחשבון שלך בלבד.
// לניתוק: מוחקים את הפריסה או את הפרויקט.
var KEY = '__KEY__';

function doGet() { return ContentService.createTextOutput('הסקריפט פועל'); }

function doPost(e) {
  var out;
  try {
    var r = JSON.parse(e.postData.contents);
    if (r.key !== KEY) out = { ok: false, error: 'key' };
    else if (!Object.prototype.hasOwnProperty.call(ACTIONS, r.action)) out = { ok: false, error: 'action' };
    else { out = ACTIONS[r.action](r) || {}; out.ok = true; }
  } catch (err) { out = { ok: false, error: 'failed' }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

var ACTIONS = {
  ping: function () {
    GmailApp.getInboxUnreadCount();
    return { email: Session.getEffectiveUser().getEmail() };
  },
  list: function (r) {
    var threads = GmailApp.search(r.unread ? 'in:inbox is:unread' : 'in:inbox', 0, 30);
    var items = [];
    GmailApp.getMessagesForThreads(threads).forEach(function (msgs) {
      msgs = msgs.filter(function (m) { return !m.isInTrash() && !m.isDraft(); });
      if (r.unread) msgs = msgs.filter(function (m) { return m.isUnread(); });
      else msgs = msgs.slice(-1);
      msgs.forEach(function (m) {
        items.push({ id: m.getId(), from: m.getFrom(), subject: m.getSubject(), date: m.getDate().getTime() });
      });
    });
    items.sort(function (a, b) { return b.date - a.date; });
    return { items: items.slice(0, 30) };
  },
  read: function (r) {
    var m = GmailApp.getMessageById(r.id);
    return { body: m.getPlainBody().slice(0, 20000), files: m.getAttachments({ includeInlineImages: false }).length };
  },
  markRead: function (r) { GmailApp.getMessageById(r.id).markRead(); },
  trash: function (r) { GmailApp.getMessageById(r.id).moveToTrash(); }
};
