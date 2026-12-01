window.Format = {
  dots: function (val) {
    if (val === null || val === undefined || val === '') return '';
    var digits = String(val).replace(/\D/g, '');
    if (!digits) return '';
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  },
  parseVndInput: function (str) {
    var digits = String(str || '').replace(/\D/g, '');
    if (!digits) return null;
    return Number(digits);
  },
  vnd: function (amount) {
    if (amount === null || amount === undefined) {
      return 'Chưa nhập';
    }
    var num = Number(amount);
    if (isNaN(num)) return 'Chưa nhập';
    var sign = num < 0 ? '-' : '';
    var absStr = String(Math.floor(Math.abs(num))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return sign + absStr + ' đ';
  },
  monthLabel: function (ym) {
    if (!ym || ym.indexOf('-') === -1) return ym || '';
    var parts = ym.split('-');
    return 'Tháng ' + parts[1] + '/' + parts[0];
  },
  dateVN: function (ymd) {
    if (!ymd || ymd.indexOf('-') === -1) return ymd || '';
    var parts = ymd.slice(0, 10).split('-');
    if (parts.length !== 3) return ymd;
    return parts[2] + '/' + parts[1] + '/' + parts[0];
  }
};