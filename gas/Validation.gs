var MAX_AMOUNT = 1000000000000; // 1.000 tỷ

function InputError_(code, message) { this.code = code; this.message = message; }
function reject_(code, message) { throw new InputError_(code, message); }

function text_(val, label, required, maxLen) {
  var s = String(val === null || val === undefined ? '' : val).replace(/[\r\n\t]+/g, ' ').trim();
  if (required && !s) reject_('INVALID_INPUT', label + ' không được để trống.');
  if (s.length > (maxLen || 120)) reject_('INVALID_INPUT', label + ' quá dài.');
  // Không cho lưu chuỗi giống số thẻ
  if (/(\d[ \-.]?){13,19}/.test(s)) reject_('SENSITIVE_DATA', label + ' có dãy số giống số thẻ. Không lưu số thẻ vào app.');
  return s;
}

function amount_(val, allowNull) {
  if (val === null || val === undefined || val === '') {
    if (allowNull) return null;
    reject_('INVALID_AMOUNT', 'Chưa nhập số tiền.');
  }
  var n = Number(val);
  if (!isFinite(n) || Math.floor(n) !== n || n < 0 || n > MAX_AMOUNT) reject_('INVALID_AMOUNT', 'Số tiền phải là số nguyên không âm.');
  return n;
}

function month_(val) {
  var s = String(val || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) reject_('INVALID_MONTH', 'Tháng không hợp lệ.');
  return s;
}

function date_(val) {
  var s = String(val || '');
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  var d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || d.toISOString().slice(0, 10) !== s) reject_('INVALID_DATE', 'Ngày không hợp lệ.');
  return s;
}

function find_(rows, id, label) {
  var r = rows.filter(function (x) { return x.id === id; })[0];
  if (!r) reject_('NOT_FOUND', 'Không tìm thấy ' + label + '. Hãy tải lại.');
  return r;
}

// Chống ghi đè giữa nhiều thiết bị
function checkVersion_(row, version) {
  if (Number(version) !== row.version) reject_('CONFLICT', 'Dữ liệu đã đổi ở nơi khác. Hãy tải lại rồi sửa.');
}

function assertUniqueName_(rows, name, exceptId) {
  var key = name.toLowerCase();
  if (rows.some(function (r) { return r.id !== exceptId && r.name.toLowerCase() === key; })) {
    reject_('DUPLICATE', 'Tên "' + name + '" đã tồn tại.');
  }
}

function assertMonthEditable_(db, monthId) {
  var m = db.months.filter(function (x) { return x.id === monthId; })[0];
  if (m && m.status === 'locked') reject_('MONTH_LOCKED', 'Tháng ' + monthLabel_(monthId) + ' đã khóa, không thể chỉnh sửa.');
}

// Giao dịch phải thuộc một tháng đã tạo và chưa khóa, để luôn thể hiện được bên Chi tiêu
function assertMonthOpen_(db, monthId) {
  if (!db.months.some(function (m) { return m.id === monthId; })) {
    reject_('NO_MONTH', 'Chưa tạo tháng ' + monthLabel_(monthId) + '. Hãy bấm "+ Tháng" trước.');
  }
  assertMonthEditable_(db, monthId);
}

function monthLabel_(id) { return id.slice(5) + '/' + id.slice(0, 4); }
