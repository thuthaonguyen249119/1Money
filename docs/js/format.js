window.Format = {
  dots: function (v) {
    var digits = String(v === null || v === undefined ? '' : v).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  },
  vnd: function (n) {
    if (n === null || n === undefined) return 'Chưa nhập';
    return (n < 0 ? '-' : '') + this.dots(Math.abs(n)) + ' ₫';
  },
  parse: function (s) {
    var d = String(s || '').replace(/\D/g, '');
    return d === '' ? null : Number(d);
  },
  month: function (id) { return id.slice(5) + '/' + id.slice(0, 4); },
  date: function (s) { return s.slice(8) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4); },
  pct: function (p) {
    if (p === null || p === undefined) return '—';
    return (p > 0 ? '+' : '') + (p * 100).toFixed(1).replace('.', ',') + '%';
  },
  signed: function (n) { return n === null ? '—' : (n > 0 ? '+' : '') + this.vnd(n); },
  short: function (n) {
    var a = Math.abs(n), s = n < 0 ? '-' : '';
    if (a >= 1e9) return s + +(a / 1e9).toFixed(1) + ' tỷ';
    if (a >= 1e6) return s + +(a / 1e6).toFixed(1) + ' tr';
    if (a >= 1e3) return s + Math.round(a / 1e3) + 'k';
    return s + a;
  }
};
