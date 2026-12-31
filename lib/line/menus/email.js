// שלבים 2 ו־3: שמיעת אימיילים, תשובה ושליחה
async function emailMenu(call) {
  call.id_list_message([{ type: 'text', data: 'האימיילים יחוברו בשלב הבא' }], { prependToNextAction: true });
}

module.exports = { emailMenu };
