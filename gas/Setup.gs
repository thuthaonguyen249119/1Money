// CHẠY TAY trong Apps Script Editor. Cả hai hàm đều sao lưu lên Drive trước; sao lưu lỗi thì dừng.
//  - Đang dùng bản trước (đã chạy resetDatabaseOnce): chạy upgradeDatabaseV3 một lần, KHÔNG mất dữ liệu.
//  - Chưa từng khởi tạo: chạy resetDatabaseOnce.
var OLD_TABS = ['templates', 'months', 'month_items', 'month_incomes', 'cards', 'card_periods', 'card_transactions',
  'audit_logs', 'investments', 'fund_values', 'savings_entries', 'inv_tx'];
var NEW_V3_TABS = ['inv_cats', 'inv_items', 'inv_dep', 'links'];

function createTab_(ss, name) {
  var sheet = ss.insertSheet(name);
  var cols = Object.keys(SCHEMA[name]);
  sheet.getRange(1, 1, 1, cols.length).setValues([cols]);
  sheet.setFrozenRows(1);
}

function upgradeDatabaseV3() {
  resetCache_();
  var props = PropertiesService.getScriptProperties();
  var version = props.getProperty('DB_VERSION');
  if (version === DB_VERSION) throw new Error('Dữ liệu đã ở phiên bản mới, không cần nâng cấp.');
  if (version !== '2') throw new Error('Không thấy dữ liệu bản trước. Nếu cài mới, hãy chạy resetDatabaseOnce.');
  var backupName = backupSpreadsheet_('1Money_DB_TruocNangCap_');
  var ss = getSpreadsheet_();
  NEW_V3_TABS.forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (sheet) ss.deleteSheet(sheet);
    createTab_(ss, name);
  });

  var months = readTable_('months'), cardTx = readTable_('card_tx');
  var oldTx = readSheet_('inv_tx', { id: 's', date: 's', sub_category: 's', description: 's', amount: 'n', version: 'n' });
  var ccqSubs = ['MBOND', 'MBFF'];
  var cats = {}, items = {}, deps = [], links = [];
  oldTx.forEach(function (t) {
    var catName = ccqSubs.indexOf(t.sub_category) !== -1 ? 'Chứng chỉ quỹ' : 'Tiền tiết kiệm';
    if (!cats[catName]) cats[catName] = { id: Utilities.getUuid(), name: catName, version: 1 };
    if (!items[t.sub_category]) items[t.sub_category] = { id: Utilities.getUuid(), cat_id: cats[catName].id, name: t.sub_category, version: 1 };
    deps.push({ id: t.id, item_id: items[t.sub_category].id, date: t.date, description: t.description, amount: t.amount, version: 1 });
  });
  months.forEach(function (m) {
    function link(ref, paid) { links.push({ id: Utilities.getUuid(), month: m.id, ref_id: ref, is_paid: paid, version: 1 }); }
    // Giữ nguyên số dư: CCQ theo tick cũ; tiết kiệm trước đây chưa trừ nguồn nên để chưa tick
    Object.keys(items).forEach(function (sub) {
      var used = inMonth_(oldTx, m.id).some(function (t) { return t.sub_category === sub; });
      if (used) link('inv:' + items[sub].id, ccqSubs.indexOf(sub) !== -1 && m.ccq_paid === true);
    });
    if (m.card_paid) {
      var seen = {};
      inMonth_(cardTx, m.id).forEach(function (t) { if (!seen[t.card_id]) { seen[t.card_id] = true; link('card:' + t.card_id, true); } });
    }
  });
  insert_('inv_cats', Object.keys(cats).map(function (k) { return cats[k]; }));
  insert_('inv_items', Object.keys(items).map(function (k) { return items[k]; }));
  insert_('inv_dep', deps);
  insert_('links', links);
  resetCache_();
  props.setProperty('DB_VERSION', DB_VERSION);
  var msg = 'Nâng cấp xong. Bản sao lưu: ' + BACKUP_FOLDER + '/' + backupName;
  console.log(msg);
  return msg;
}

// XÓA toàn bộ tab dữ liệu của app và tạo cấu trúc mới. Chỉ dành cho lần khởi tạo đầu tiên.
function resetDatabaseOnce() {
  resetCache_();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('DB_VERSION')) {
    throw new Error('Database đã được khởi tạo. Không xóa lại để tránh mất dữ liệu (nâng cấp: chạy upgradeDatabaseV3).');
  }
  var backupName = backupSpreadsheet_('1Money_DB_TruocKhiXoa_');
  var ss = getSpreadsheet_();
  var temp = ss.getSheetByName('_tmp') || ss.insertSheet('_tmp');
  OLD_TABS.concat(Object.keys(SCHEMA)).forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (sheet) ss.deleteSheet(sheet);
  });
  Object.keys(SCHEMA).forEach(function (name) { createTab_(ss, name); });
  ss.deleteSheet(temp);
  resetCache_();
  props.setProperty('DB_VERSION', DB_VERSION);
  var msg = 'Đã khởi tạo dữ liệu mới. Bản sao lưu dữ liệu cũ: ' + BACKUP_FOLDER + '/' + backupName;
  console.log(msg);
  return msg;
}
