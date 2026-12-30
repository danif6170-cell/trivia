// שלבים 4 ו־5: חיפוש, בחירה וניגון
async function songsMenu(call) {
  call.id_list_message([{ type: 'text', data: 'השירים יחוברו בשלב הבא' }], { prependToNextAction: true });
}

module.exports = { songsMenu };
