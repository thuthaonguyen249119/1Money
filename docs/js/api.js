window.ApiClient = {
    getToken: function () {
        return localStorage.getItem('1money_session_token') || '';
    },
    setToken: function (token) {
        if (token) {
            localStorage.setItem('1money_session_token', token);
        } else {
            localStorage.removeItem('1money_session_token');
        }
    },
    call: async function (action, data) {
        var payload = {
            action: action,
            session_token: this.getToken(),
            data: data || {}
        };

        var res = await fetch(window.APP_CONFIG.GAS_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(payload)
        });

        if (!res.ok) {
            throw new Error('Lỗi mạng: ' + res.status);
        }
        return await res.json();
    }
};