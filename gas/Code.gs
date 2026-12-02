// Điểm vào của Web App. Frontend gửi POST với Content-Type text/plain để tránh CORS preflight.
function doPost(e) {
  try {
    resetCache_();
    if (!e || !e.postData || !e.postData.contents) return json_(fail_('BAD_REQUEST', 'Thiếu dữ liệu gửi lên.'));
    var body = JSON.parse(e.postData.contents);
    var action = String(body.action || '');
    var data = body.data || {};

    if (action === 'auth_login') return json_(handleAuthLogin(data.id_token));

    var session = verifySession(body.session_token);
    if (!session.ok) return json_(session);
    if (action === 'auth_me') return json_(ok_({ email: session.email, expires_at: session.expires_at }));
    if (action === 'auth_logout') return json_(handleAuthLogout(body.session_token));

    var lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) return json_(fail_('BUSY', 'Hệ thống đang bận, vui lòng thử lại.'));
    try {
      return json_(dispatch_(action, data, String(body.request_id || '')));
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    var msg = String(err && err.message);
    if (msg === 'DB_NOT_READY') return json_(fail_('DB_NOT_READY', 'Chưa khởi tạo dữ liệu. Hãy chạy upgradeDatabaseV3 (đã dùng bản trước) hoặc resetDatabaseOnce (cài mới) trong Apps Script.'));
    return json_(fail_('SERVER_ERROR', 'Lỗi xử lý trên server.'));
  }
}

function dispatch_(action, data, requestId) {
  if (action === 'backup_create') return handleBackupCreate_();
  assertDbReady_();
  if (action === 'state_get') return ok_(buildState_(loadDb_(), data.month));

  var handler = ACTIONS[action];
  if (!handler) return fail_('UNKNOWN_ACTION', 'Thao tác không được hỗ trợ.');

  // Chống ghi 2 lần khi gửi lại cùng request_id
  var cache = CacheService.getScriptCache();
  if (requestId && cache.get('REQ_' + requestId)) return ok_(buildState_(loadDb_(), data.view_month));

  var db = loadDb_();
  // Chụp lại giao dịch thẻ trước khi ghi (hàm sửa thay đổi trực tiếp đối tượng trong db)
  var before = { card_tx: db.card_tx.map(strip_) };
  var result = handler(data, db);
  if (result && result.ok === false) return result;
  if (requestId) cache.put('REQ_' + requestId, '1', 600);

  var notices = [result && result.notice, syncLinkedTicks_(before, loadDb_())].filter(Boolean);
  var state = buildState_(loadDb_(), (result && result.month) || data.view_month);
  state.notice = notices.join(' ');
  return ok_(state);
}

function ok_(data) { return { ok: true, data: data }; }
function fail_(code, message) { return { ok: false, error: { code: code, message: message } }; }
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
